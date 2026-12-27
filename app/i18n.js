'use strict';
// Keep user-provided data out of this dictionary. Its keys are English UI copy.
const HiveI18n=(()=>{
  const names={en:'English',ru:'Русский',uk:'Українська',fr:'Français',de:'Deutsch',pl:'Polski',es:'Español',pt:'Português'};
  const codes=Object.keys(names);
  const requested=new URL(location.href).searchParams.get('lang')?.toLowerCase().split('-')[0];
  const language=codes.includes(requested)?requested:'en';
  const column=codes.indexOf(language)-1;
  const translate=key=>column<0?key:(hiveStrings[key]?.[column]??key);
  const decimal=new Intl.NumberFormat(language).format(1.1)[1];
  function change(code){
    if(!codes.includes(code)||code===language)return;
    const url=new URL(location.href);
    url.searchParams.set('lang',code);
    location.replace(url.href);
  }
  function selector(){
    return '<label class="locale" for="language">'+translate('Interface language')+
      '<select id="language" dir="ltr">'+codes.map(code=>
        '<option lang="'+code+'" value="'+code+'"'+(code===language?' selected':'')+'>'+names[code]+'</option>'
      ).join('')+'</select></label>';
  }
  const countries={"ABW":"AW","AFG":"AF","AGO":"AO","AIA":"AI","ALA":"AX","ALB":"AL","AND":"AD","ARE":"AE","ARG":"AR","ARM":"AM","ASM":"AS","ATA":"AQ","ATF":"TF","ATG":"AG","AUS":"AU","AUT":"AT","AZE":"AZ","BDI":"BI","BEL":"BE","BEN":"BJ","BES":"BQ","BFA":"BF","BGD":"BD","BGR":"BG","BHR":"BH","BHS":"BS","BIH":"BA","BLM":"BL","BLR":"BY","BLZ":"BZ","BMU":"BM","BOL":"BO","BRA":"BR","BRB":"BB","BRN":"BN","BTN":"BT","BVT":"BV","BWA":"BW","CAF":"CF","CAN":"CA","CCK":"CC","CHE":"CH","CHL":"CL","CHN":"CN","CIV":"CI","CMR":"CM","COD":"CD","COG":"CG","COK":"CK","COL":"CO","COM":"KM","CPV":"CV","CRI":"CR","CUB":"CU","CUW":"CW","CXR":"CX","CYM":"KY","CYP":"CY","CZE":"CZ","DEU":"DE","DJI":"DJ","DMA":"DM","DNK":"DK","DOM":"DO","DZA":"DZ","ECU":"EC","EGY":"EG","ERI":"ER","ESH":"EH","ESP":"ES","EST":"EE","ETH":"ET","FIN":"FI","FJI":"FJ","FLK":"FK","FRA":"FR","FRO":"FO","FSM":"FM","GAB":"GA","GBR":"GB","GEO":"GE","GGY":"GG","GHA":"GH","GIB":"GI","GIN":"GN","GLP":"GP","GMB":"GM","GNB":"GW","GNQ":"GQ","GRC":"GR","GRD":"GD","GRL":"GL","GTM":"GT","GUF":"GF","GUM":"GU","GUY":"GY","HKG":"HK","HMD":"HM","HND":"HN","HRV":"HR","HTI":"HT","HUN":"HU","IDN":"ID","IMN":"IM","IND":"IN","IOT":"IO","IRL":"IE","IRN":"IR","IRQ":"IQ","ISL":"IS","ISR":"IL","ITA":"IT","JAM":"JM","JEY":"JE","JOR":"JO","JPN":"JP","KAZ":"KZ","KEN":"KE","KGZ":"KG","KHM":"KH","KIR":"KI","KNA":"KN","KOR":"KR","KWT":"KW","LAO":"LA","LBN":"LB","LBR":"LR","LBY":"LY","LCA":"LC","LIE":"LI","LKA":"LK","LSO":"LS","LTU":"LT","LUX":"LU","LVA":"LV","MAC":"MO","MAF":"MF","MAR":"MA","MCO":"MC","MDA":"MD","MDG":"MG","MDV":"MV","MEX":"MX","MHL":"MH","MKD":"MK","MLI":"ML","MLT":"MT","MMR":"MM","MNE":"ME","MNG":"MN","MNP":"MP","MOZ":"MZ","MRT":"MR","MSR":"MS","MTQ":"MQ","MUS":"MU","MWI":"MW","MYS":"MY","MYT":"YT","NAM":"NA","NCL":"NC","NER":"NE","NFK":"NF","NGA":"NG","NIC":"NI","NIU":"NU","NLD":"NL","NOR":"NO","NPL":"NP","NRU":"NR","NZL":"NZ","OMN":"OM","PAK":"PK","PAN":"PA","PCN":"PN","PER":"PE","PHL":"PH","PLW":"PW","PNG":"PG","POL":"PL","PRI":"PR","PRK":"KP","PRT":"PT","PRY":"PY","PSE":"PS","PYF":"PF","QAT":"QA","REU":"RE","ROU":"RO","RUS":"RU","RWA":"RW","SAU":"SA","SDN":"SD","SEN":"SN","SGP":"SG","SGS":"GS","SHN":"SH","SJM":"SJ","SLB":"SB","SLE":"SL","SLV":"SV","SMR":"SM","SOM":"SO","SPM":"PM","SRB":"RS","SSD":"SS","STP":"ST","SUR":"SR","SVK":"SK","SVN":"SI","SWE":"SE","SWZ":"SZ","SXM":"SX","SYC":"SC","SYR":"SY","TCA":"TC","TCD":"TD","TGO":"TG","THA":"TH","TJK":"TJ","TKL":"TK","TKM":"TM","TLS":"TL","TON":"TO","TTO":"TT","TUN":"TN","TUR":"TR","TUV":"TV","TWN":"TW","TZA":"TZ","UGA":"UG","UKR":"UA","UMI":"UM","URY":"UY","USA":"US","UZB":"UZ","VAT":"VA","VCT":"VC","VEN":"VE","VGB":"VG","VIR":"VI","VNM":"VN","VUT":"VU","WLF":"WF","WSM":"WS","YEM":"YE","ZAF":"ZA","ZMB":"ZM","ZWE":"ZW"};
  const regions=code=>Intl.DisplayNames&&new Intl.DisplayNames(code,{type:'region'});
  const labels=regions(language);
  const regionName=iso=>labels?.of(iso)||iso;
  function localizeCountries(list){
    for(const place of list){
      const iso=countries[place.code];
      if(!iso)continue;
      place.iso=iso;
      place.localName=place.name;
      place.name=labels?.of(iso)||place.name;
    }
  }
  // Only the search panel needs the other interface languages.
  function countryLabels(list){
    const locales=codes.map(regions).filter(Boolean);
    return list.map(place=>[place,[place.name,place.localName,place.iso,place.code,place.iso==='GB'?'UK':null,
      ...locales.map(d=>d.of(place.iso))].filter(Boolean)]);
  }
  // Rows follow codes. Translate only a separate road type at an expected
  // end of a labelled street, never a business, house number or name part.
  const roadTypes=[
    ['Street','улица','вулиця','Rue','Straße','ulica','Calle','Rua'],
    ['Lane','переулок','провулок','Ruelle','Gasse','zaułek','Callejón','Travessa'],
    ['Avenue','проспект','проспект','Avenue','Allee','aleja','Avenida','Avenida'],
    ['Road','дорога','дорога','Route','Straße','droga','Carretera','Estrada'],
    ['Boulevard','бульвар','бульвар','Boulevard','Boulevard','bulwar','Bulevar','Avenida'],
    ['Square','площадь','площа','Place','Platz','plac','Plaza','Praça']
  ];
  const suffix=new Map(),prefix=new Map();
  for(const row of roadTypes)for(const [i,word] of row.entries()){
    const key=word.toLowerCase(),lang=codes[i];
    if(['en','ru','uk','de'].includes(lang)&&!suffix.has(key))suffix.set(key,row);
    if(lang!=='en'&&lang!=='de'&&!prefix.has(key))prefix.set(key,row);
  }
  const cyrillic=language==='ru'||language==='uk';
  function roadName(name){
    const first=name.indexOf(' '),last=name.lastIndexOf(' ');
    if(first<=0)return name;
    const before=prefix.get(name.slice(0,first).toLowerCase());
    const after=suffix.get(name.slice(last+1).toLowerCase());
    if(!!before===!!after)return name;
    const row=before||after,word=row[column+1];
    const original=before?name.slice(0,first):name.slice(last+1);
    if(word.toLowerCase()===original.toLowerCase())return name;
    const proper=before?name.slice(first+1):name.slice(0,last);
    if(language==='en'||language==='de'||cyrillic&&after&&/[а-яіїє]/i.test(original))
      return proper+' '+word;
    return word+' '+proper;
  }
  function streetName(place){
    if(place.layer==='housenumber')return place.name;
    if(place[language])return place[language];
    let name=place.name;
    if(!cyrillic&&name&&!/\p{Script=Latin}/u.test(name))
      name=place.latin||place.international||place.en||name;
    name||=place.international||place.latin||codes.map(code=>place[code]).find(Boolean);
    return name&&place.layer==='transportation_name'?roadName(name):name;
  }
  function streetNames(place){
    if(place.layer==='housenumber')return [place.name];
    return [streetName(place),place.name,place.latin,place.international,...codes.map(code=>place[code])].filter(Boolean);
  }
  document.documentElement.lang=language;
  document.title='HIVEMAP · '+translate('Honeycomb Earth Map');
  if(column>=0){
    // Translate the static markup before the application adds icons or binds controls.
    // Skip inline scripts, including the offline build's binary data blocks.
    const tree=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,{
      acceptNode(node){
        return node.parentElement.matches('script,style')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT;
      }
    });
    let node;
    while((node=tree.nextNode())){
      const key=node.data.trim();
      if(key&&Object.hasOwn(hiveStrings,key))node.data=node.data.replace(key,()=>translate(key));
    }
    for(const attr of ['aria-label','placeholder','title','alt']){
      for(const element of document.body.querySelectorAll('['+attr+']')){
        const key=element.getAttribute(attr);
        if(key)element.setAttribute(attr,translate(key));
      }
    }
  }
  return {language,decimal,translate,change,selector,localizeCountries,streetName,streetNames,regionName,countryLabels};
})();
function tr(key){return HiveI18n.translate(key)}
