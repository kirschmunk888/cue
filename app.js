'use strict';
function mountReader(show){
const {slides}=show;
const withSound=!!show.audio;
const totalTime=Math.round(show.duration||slides[slides.length-1].end);

const $=id=>document.getElementById(id);
const app=$('app'),audio=$('sound'),words=$('words'),box=$('box'),stage=$('stage'),slider=$('slider');
const defaults={size:100,width:88,leading:116,mirror:false};
const limits={size:[45,220,'Размер текста'],width:[30,100,'Ширина колонки'],leading:[100,165,'Межстрочный интервал']};
const key='cue.type.v1';
const settings={...defaults};
try{
 const s=JSON.parse(localStorage.getItem(key));
 if(s){for(const [k,[min,max]] of Object.entries(limits))if(Number.isInteger(s[k])&&s[k]>=min&&s[k]<=max)settings[k]=s[k];settings.mirror=s.mirror===true}
}catch{}
function save(){try{localStorage.setItem(key,JSON.stringify(settings))}catch{}}
let index=0,part=0,first=0,running=false,paused=false,finished=false,editing=false,param='size',layout=[],unit=1,actualSize=0;
let frame=0,resizeId=0,nonce=0,wake=null,notifier=0,restoreTimer=0;
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
const format=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const two=n=>String(n).padStart(2,'0');
const nSlides=slides.length;
$('topic').textContent=show.title;
$('clock').lastElementChild.textContent=' / '+format(totalTime);
$('clock').hidden=!withSound;
$('play').hidden=!withSound;
$('silent').hidden=withSound;
$('steps').classList.toggle('many',nSlides>32);
$('app').hidden=false;
if(withSound){audio.src=show.audio;audio.load()}

const text=slides.map(s=>s.lines.join(' ').split(' '));
const lengths=new Map();
const ctx=document.createElement('canvas').getContext('2d');
function metrics(){
 ctx.font='700 100px "Helvetica Neue",Arial,sans-serif';
 lengths.clear();
}
function widthEm(t){
 if(!lengths.has(t))lengths.set(t,ctx.measureText(t).width/100);
 return lengths.get(t)
}
function notice(msg,delay=2400){
 clearTimeout(notifier);$('notice').textContent=msg;$('notice').hidden=false;
 notifier=setTimeout(()=>$('notice').hidden=true,delay);
}
function splitLines(n,limit,keepLines){
 const terms=text[n];
 if(keepLines&&slides[n].lines.every(line=>widthEm(line)<=limit)){
  let pos=0;return slides[n].lines.map(line=>{const start=pos;pos+=line.split(' ').length;return {line,start}})
 }
 // Prefer balanced short lines and breaks after punctuation.
 const costs=Array(terms.length+1).fill(Infinity),next=[];costs[terms.length]=0;
 for(let j=terms.length-1;j>=0;j--){
  let line='';
  for(let k=j;k<terms.length;k++){
   line+=(k>j?' ':'')+terms[k];const width=widthEm(line);
   if(width>limit&&k!==j)break;
   const orphan=/^(a|an|the|of|to|on|in|their|and|for|by|with|or|your)$/i.test(terms[k]) ? .32 : 0;
   const penalty=/[.,?!]$/.test(terms[k])?-.14:0;
   const cost=costs[k+1]+30+Math.pow(1-width/limit,2)+orphan+penalty;
   if(cost<costs[j]){costs[j]=cost;next[j]=k+1}
  }
 }
 const result=[];
 for(let j=0;j<terms.length;j=next[j])result.push({line:terms.slice(j,next[j]).join(' '),start:j});
 return result
}
function available(col){
 return {w:Math.max(1,Math.floor(stage.clientWidth*col/100)-6),h:Math.max(1,stage.clientHeight-10)};
}
function fitSize(col,leading,preferOriginal=false){
 const {w,h}=available(col);
 const maxEm=Math.max(...text.flat().map(widthEm));
 let lo=2,hi=Math.min(250,w/maxEm);
 const normal=preferOriginal&&stage.clientWidth>stage.clientHeight*1.35;
 for(let it=0;it<12;it++){
  let mid=(lo+hi)/2;
  const ok=slides.every((s,n)=>{
   if(normal)return s.lines.length*mid*leading/100<=h&&s.lines.every(x=>widthEm(x)*mid<=w);
   return splitLines(n,w/mid,false).length*mid*leading/100<=h;
  });
  if(ok)lo=mid;else hi=mid;
 }
 return lo
}
function partsFor(n,maxLines,limit){
 let lines=splitLines(n,limit,true);
 const packed=splitLines(n,limit,false);
 if(lines.length>maxLines&&packed.length<lines.length)lines=packed;
 const count=Math.ceil(lines.length/maxLines),list=[];
 for(let k=0;k<count;k++){
  const firstLine=Math.ceil(lines.length*k/count),end=Math.ceil(lines.length*(k+1)/count);
  list.push({start:slides[n].times[lines[firstLine].start],copy:lines.slice(firstLine,end).map(v=>v.line).join('\n')});
 }
 return list;
}
function reflow(){
 if(!stage.clientWidth||!stage.clientHeight)return;
 const {size,width,leading}=settings;
 const {w,h}=available(width);
 const desired=unit*size/100;
 actualSize=Math.floor(Math.min(desired,h*100/leading)*4)/4;
 const lines=Math.max(1,Math.floor(h*100/(actualSize*leading)));
 layout=slides.map((_,n)=>partsFor(n,lines,w/actualSize));
 words.style.fontSize=actualSize+'px';words.style.lineHeight=leading/100;
 box.style.width=width+'%';
 box.classList.toggle('reversed',settings.mirror);
 $('mirror').setAttribute('aria-pressed',String(settings.mirror));
 if(paused||running)part=partAt(index,audio.currentTime);
 else part=clamp(part,0,layout[index].length-1);
 draw();
}
function resize(){
 cancelAnimationFrame(resizeId);resizeId=requestAnimationFrame(()=>{
  const v=window.visualViewport;
  const vh=Math.floor(v&&v.scale===1?Math.min(v.height,innerHeight):innerHeight);
  document.documentElement.style.setProperty('--ht',vh+'px');
  const defaultArea=available(defaults.width);
  unit=fitSize(defaults.width,defaults.leading,true)*(stage.clientWidth>stage.clientHeight? .99 : .94);
  // Keep the original fourteen cues intact on the first run in either orientation.
  for(let tries=0;tries<20;tries++){
   const heightLines=Math.floor(defaultArea.h/(unit*defaults.leading/100));
   if(slides.every((_,j)=>partsFor(j,heightLines,defaultArea.w/unit).length===1))break;
   unit*=.98;
  }
  reflow()
 });
}
function partAt(n,t){
 const list=layout[n];let pos=0;
 while(pos+1<list.length&&t>=list[pos+1].start-.13)pos++;
 return pos;
}
function draw(){
 if(!layout.length)return;
 const list=layout[index],current=list[part];
 // A long word should not reduce the type size of every other line.
 const allowed=Math.max(box.clientWidth-6,1);
 const display=document.createDocumentFragment();
 for(const [k,line] of current.copy.split('\n').entries()){
  if(k)display.append('\n');
  const scale=allowed/(actualSize*widthEm(line));
  if(scale>=1)display.append(line);
  else{
   const span=document.createElement('span');span.textContent=line;
   span.style.fontSize=scale+'em';span.style.lineHeight='1';
   display.append(span)
  }
 }
 words.replaceChildren(display);
 words.style.transform='none';
 // Account for small font metric differences between iOS versions.
 const ratio=Math.min(1,(box.clientWidth-2)/words.scrollWidth,(stage.clientHeight-2)/words.scrollHeight);
 if(ratio<1)words.style.transform='scale('+ratio+')';
 $('counter').textContent=two(index+1)+' / '+nSlides;
 const badge=$('parts');badge.hidden=list.length===1;
 badge.textContent=(part+1)+' из '+list.length;
 $('prev').disabled=!index&&!part;$('next').disabled=index===nSlides-1&&part===list.length-1;
 Array.from($('steps').children).forEach((el,k)=>{el.classList.toggle('past',k<index);if(k===index)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current')});
 $('clock').firstElementChild.textContent=format(finished?totalTime:running||paused?audio.currentTime:part?current.start:slides[index].at);
}
function updateBar(){
 const [low,high,title]=limits[param],v=settings[param];
 slider.min=low;slider.max=high;slider.value=v;slider.setAttribute('aria-label',title);slider.setAttribute('aria-valuetext',v+'%');
 slider.style.setProperty('--done',100*(v-low)/(high-low)+'%');$('value').textContent=v+'%';
 $('less').disabled=v===low;$('more').disabled=v===high;
 for(const b of $('params').children)b.setAttribute('aria-pressed',String(param===b.dataset.param));
}
function change(v){
 const [lo,hi]=limits[param];
 settings[param]=clamp(v,lo,hi);part=0;updateBar();reflow();save();
}
function explain(){
 const multi=layout.some(list=>list.length>1);
 if(multi)notice('Длинные фразы будут открываться по частям в такт голосу.',2100)
}
function edit(on){
 clearTimeout(restoreTimer);
 editing=on;app.classList.toggle('edit',on);$('notice').hidden=true;
 if(on)updateBar();else save();resize();
}
$('type').onclick=()=>edit(true);
$('done').onclick=()=>edit(false);
$('params').onclick=e=>{const b=e.target.closest('button');if(b){param=b.dataset.param;updateBar();$('notice').hidden=true}};
$('defaults').onclick=()=>{Object.assign(settings,{...defaults,mirror:settings.mirror});part=0;updateBar();reflow();save();notice('Настройки текста сброшены',1100)};
$('fit').onclick=()=>{
 const size=Math.floor(100*fitSize(settings.width,settings.leading)/unit);
 settings.size=clamp(size,limits.size[0],limits.size[1]);part=0;reflow();
 while(layout.some(list=>list.length>1)&&settings.size>limits.size[0]){settings.size--;reflow()}
 updateBar();save();
 notice(layout.every(list=>list.length===1)?'Все слайды помещаются целиком':'Для целых слайдов немного расширь колонку',1600);
};
slider.oninput=()=>{clearTimeout(notifier);$('notice').hidden=true;change(Number(slider.value))};
slider.onchange=explain;
function step(delta){
 const old=settings[param];change(old+delta);
 clearTimeout(restoreTimer);restoreTimer=setTimeout(explain,600)
}
$('less').onclick=()=>step(-1);$('more').onclick=()=>step(1);
$('mirror').onclick=()=>{settings.mirror=!settings.mirror;save();reflow()};
async function stayAwake(){
 if(!navigator.wakeLock||wake||!running)return;
 try{
  const req=await navigator.wakeLock.request('screen');
  if(!running){await req.release();return}
  wake=req;req.addEventListener('release',()=>{if(wake===req)wake=null})
 }catch{}
}
function stop(retain=false,end=false){
 nonce++;running=false;paused=retain;finished=end;cancelAnimationFrame(frame);
 audio.pause();app.classList.remove('running');$('pause').hidden=true;
 if(wake){wake.release().catch(()=>{});wake=null}
 $('playText').textContent=end?'Сначала':paused?'Продолжить':'С озвучкой';
 draw()
}
function jump(n,k=0){
 if(n<0||n>=nSlides)return;
 stop();index=n;part=k;draw()
}
function stepPage(dir){
 const k=part+dir;
 if(k>=0&&k<layout[index].length)jump(index,k);
 else if(dir<0&&index>0)jump(index-1,layout[index-1].length-1);
 else if(dir>0&&index+1<nSlides)jump(index+1);
}
function sync(){
 const t=audio.currentTime;
 let n=first;while(n<nSlides-1&&t>=slides[n+1].s)n++;
 const k=partAt(n,t);
 if(n!==index||k!==part){index=n;part=k;draw()}
}
function tick(){
 if(!running)return;
 sync();frame=requestAnimationFrame(tick)
}
async function toggle(){
 if(!withSound){stepPage(1);return}
 if(running){stop(true);return}
 if(finished)jump(0);
 clearTimeout(restoreTimer);$('notice').hidden=true;
 if(!paused){part=0;first=index;draw();try{audio.currentTime=slides[index].at}catch{}}
 const id=++nonce;running=true;paused=false;finished=false;
 app.classList.add('running');$('pause').hidden=false;
 try{
  await audio.play();if(id!==nonce||!running)return;
  stayAwake();tick()
 }catch(err){
  if(id!==nonce)return;
  stop();notice('Не удалось запустить звук. Проверь соединение и нажми ещё раз.',4300)
 }
}
audio.addEventListener('error',()=>{if(running)stop(true);notice('Звук не загрузился. Обнови страницу при подключённом интернете.',4500)});
audio.addEventListener('ended',()=>{index=nSlides-1;part=layout[index].length-1;stop(false,true)});
audio.addEventListener('pause',()=>{if(running&&audio.paused&&!audio.ended)stop(true)});
audio.addEventListener('loadedmetadata',()=>{if(running&&first>0&&audio.currentTime<.3)audio.currentTime=slides[first].at});
$('play').onclick=toggle;$('pause').onclick=()=>stop(true);
$('reset').onclick=()=>jump(0);$('prev').onclick=()=>stepPage(-1);$('next').onclick=()=>stepPage(1);
for(let n=0;n<nSlides;n++){
 const btn=document.createElement('button');btn.setAttribute('aria-label','Слайд '+(n+1));btn.title='Слайд '+(n+1);btn.onclick=()=>jump(n);$('steps').append(btn)
}
if(document.fullscreenEnabled&&document.documentElement.requestFullscreen&&!navigator.standalone&&!matchMedia('(display-mode: standalone)').matches)$('full').hidden=false;
$('full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{notice('Для полноэкранного режима открой суфлёр с экрана «Домой».')}};
let startX=0;
stage.onpointerdown=e=>{startX=e.clientX};
stage.onclick=e=>{
 if(running)return;
 const b=stage.getBoundingClientRect();
 const delta=e.clientX-startX;
 if(Math.abs(delta)>45)stepPage(delta>0?-1:1);
 else if(paused&&!editing)toggle();
 else stepPage(e.clientX-b.left<b.width*(editing ? .5 : .23)?-1:1)
};
// HID controllers send regular key events, including digits on the PIXAERO BLE-M3.
const panel=$('remotePanel'),rcStatus=$('rcStatus'),rcKey='cue.remote.v1';
const rcInitial={prev:'1',next:'2',play:'3',replay:'4'};
const rcTitles={prev:'Назад',next:'Вперёд',play:'Пуск / пауза',replay:'Повтор фразы'};
const rcShortcuts={ArrowLeft:'prev',ArrowUp:'prev',PageUp:'prev',ArrowRight:'next',ArrowDown:'next',PageDown:'next',
 MediaTrackNext:'next',MediaTrackPrevious:'prev',MediaPlayPause:'play',KeyP:'play',Home:'start',End:'end'};
const rcLabels={ArrowLeft:'←',ArrowRight:'→',ArrowDown:'↓',ArrowUp:'↑',PageUp:'PgUp',PageDown:'PgDn',
 MediaTrackNext:'Next',MediaTrackPrevious:'Prev',MediaPlayPause:'Play',Space:'Пробел',NumpadEnter:'Enter ↵'};
let bindings={...rcInitial},arming='';
try{
 const saved=JSON.parse(localStorage.getItem(rcKey));
 const codes=Object.keys(rcInitial).map(a=>saved?.[a]);
 if(codes.every(k=>typeof k==='string'&&k.length>0&&k.length<=40)&&new Set(codes).size===codes.length)
  for(const a in bindings)bindings[a]=saved[a];
}catch{}
function codeFor(e){
 if(/^\d$/.test(e.key))return e.key;
 let k=(e.code&&e.code!=='Unidentified')?e.code:e.key;
 if(!k||['Unidentified','Dead','Process','CapsLock','NumLock','Tab'].includes(k)||/^(Alt|Shift|Meta|Control|Fn)/.test(k))return '';
 if(k===' '||k==='Spacebar')return 'Space';
 if(/^[a-z]$/i.test(k))return 'Key'+k.toUpperCase();
 return k.replace(/^(Digit|Numpad)(\d)$/,'$2');
}
function keyLabel(k){return Object.prototype.hasOwnProperty.call(rcLabels,k)?rcLabels[k]:k.replace(/^Key([A-Z])$/,'$1')}
function actionFor(k){
 return Object.keys(bindings).find(a=>bindings[a]===k)||
  (k==='Space'?(running||paused?'play':'next'):Object.prototype.hasOwnProperty.call(rcShortcuts,k)?rcShortcuts[k]:'');
}
function showRemote(msg='Нажми кнопку на пульте для проверки',persist=false){
 if(persist)try{localStorage.setItem(rcKey,JSON.stringify(bindings))}catch{msg+=' · Только до перезагрузки'}
 rcStatus.textContent=msg;
 for(const btn of $('rcBinds').children){
  const a=btn.dataset.rc,wait=arming===a;
  btn.setAttribute('aria-pressed',String(wait));
  btn.querySelector('kbd').textContent=wait?'…':keyLabel(bindings[a]);
 }
}
$('remote').onclick=()=>{
 arming='';$('rcHelp').open=false;showRemote();panel.showModal();panel.scrollTop=0;
};
$('rcDone').onclick=()=>panel.close();
panel.onclose=()=>{arming='';$('remote').blur()};
$('rcReset').onclick=()=>{arming='';bindings={...rcInitial};showRemote('Назначены кнопки 1, 2, 3 и 4',true)};
$('rcBinds').onclick=e=>{
 const a=e.target.closest('button')?.dataset.rc;if(!a)return;
 arming=arming===a?'':a;
 showRemote(arming?'Нажми кнопку для действия «'+rcTitles[arming]+'»':undefined)
};
function checkRemote(k){
 const a=actionFor(k);
 if(!arming){
  const label=rcTitles[a]||({start:'В начало',end:'В конец'})[a]||'Выбери действие ниже';
  showRemote('Кнопка '+keyLabel(k)+' · '+label);return
 }
 const target=arming;arming='';
 let msg=rcTitles[target]+' · '+keyLabel(k);
 // Reusing a bound button swaps the two, keeping both actions available.
 if(a&&a!==target&&bindings[a]===k){
  bindings[a]=bindings[target];msg+='   /   '+rcTitles[a]+' · '+keyLabel(bindings[a])
 }
 bindings[target]=k;
 showRemote(msg,true)
}
function runRemote(action){
 if(!layout.length||panel.open||$('issue').open)return;
 if(action==='play'){if(!editing)toggle();return}
 if(action==='replay'){if(!editing){jump(index);if(withSound)toggle()}return}
 if(action==='start'||action==='end'){jump(action==='start'?0:nSlides-1);return}
 const dir=action==='prev'?-1:1;
 if(running){
  const dest=index+dir;
  if(dest>=0&&dest<nSlides){jump(dest);toggle()}
 }else stepPage(dir)
}
window.addEventListener('keydown',e=>{
 if($('issue').open||e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return;
 const k=codeFor(e);if(!k)return;
 if(k==='Escape'){
  e.preventDefault();if(e.repeat)return;
  if(panel.open)panel.close();else if(editing)edit(false);else if(running)stop(true);return
 }
 if(panel.open){e.preventDefault();if(!e.repeat)checkRemote(k);return}
 if(e.target===slider)return;
 const action=actionFor(k);if(!action)return;
 e.preventDefault();if(!e.repeat)runRemote(action)
});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)stop(true);if(!document.hidden)resize()});
window.addEventListener('resize',resize);
window.addEventListener('orientationchange',()=>{resize();setTimeout(resize,300)});
if(window.visualViewport)window.visualViewport.addEventListener('resize',resize);
metrics();resize();if(document.fonts)document.fonts.ready.then(()=>{metrics();resize()});

return {
 canSwitch:()=>!running&&!editing&&!paused&&!panel.open&&!$('issue').open&&(finished||(!index&&!part)),
 active:()=>running,
 notice
};
}
