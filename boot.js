'use strict';
(()=>{
 const el=id=>document.getElementById(id);
 const dbName='cue.screen.'+new URL('./',location.href).pathname;
 const standalone=!!navigator.standalone||matchMedia('(display-mode:standalone)').matches;
 let db,reader,current,key,stream,cameraId=0,busy=false,saved=false,cached=false,pending,checking=false,lastCheck=0;
 const set=(id,content)=>{el(id).textContent=content};
 const status=text=>set('pairStatus',text);
 function openDB(){
  return new Promise((ok,no)=>{
   const q=indexedDB.open(dbName,1);
   q.onupgradeneeded=()=>q.result.createObjectStore('library');
   q.onsuccess=()=>ok(q.result);
   q.onerror=q.onblocked=()=>no(Error('storage'));
  });
 }
 function access(value){
  return new Promise((ok,no)=>{
   if(!db)return no(Error('storage'));
   const tx=db.transaction('library',value?'readwrite':'readonly');
   const store=tx.objectStore('library');
   const q=value?store.put(value,'last'):store.get('last');
   tx.oncomplete=()=>ok(q.result);
   tx.onerror=tx.onabort=()=>no(Error('storage'));
  });
 }
 function offline(){
  set('availability',!saved?'Не удалось сохранить выпуск. Проверь свободное место на телефоне.':cached?'Готово без интернета':'Выпуск сохранён. Проверяем доступность без сети.');
 }
 if('serviceWorker' in navigator){
  navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).then(()=>{cached=true;offline()}).catch(()=>set('availability','Офлайн-запуск недоступен в этом браузере.'));
 }
 const hex=buf=>Array.from(new Uint8Array(buf),n=>n.toString(16).padStart(2,'0')).join('');
 async function net(path,isBytes=false){
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),isBytes?35000:8000);
  try{
   const res=await fetch(path,{credentials:'omit',cache:'no-store',signal:abort.signal,redirect:'error'});
   if(!res.ok)throw Error('network');
   return isBytes?await res.arrayBuffer():await res.json();
  }finally{clearTimeout(timer)}
 }
 async function fetchRecord(old){
  const meta=await net('./now.json?t='+Date.now());
  if(!Number.isSafeInteger(meta.revision)||!(/^[a-f0-9]{64}$/.test(meta.digest)))throw Error('version');
  if(old&&old.revision>=meta.revision)return null;
  const bytes=await net('./episode.bin?v='+meta.digest,true);
  if(hex(await crypto.subtle.digest('SHA-256',bytes))!==meta.digest)throw Error('version');
  return {bytes,revision:meta.revision}
 }
 function probe(src){
  return new Promise((ok,no)=>{
   const a=new Audio(),timer=setTimeout(()=>finish(0),10000);
   function finish(t){clearTimeout(timer);a.onerror=a.onloadedmetadata=null;a.removeAttribute('src');a.load();t&&isFinite(t)?ok(t):no(Error('audio'))}
   a.onloadedmetadata=()=>finish(a.duration);a.onerror=()=>finish(0);
   a.preload='metadata';a.src=src;a.load();
  })
 }
 async function unpack(rec,k){
  const iv=new Uint8Array(rec.bytes,0,12);
  let plain;
  try{plain=await crypto.subtle.decrypt({name:'AES-GCM',iv},k,new Uint8Array(rec.bytes,12))}
  catch{throw Error('key')}
  const size=new DataView(plain).getUint32(0);
  const show=JSON.parse(new TextDecoder().decode(new Uint8Array(plain,4,size)));
  if(show.version!==1||show.revision!==rec.revision||!Array.isArray(show.slides)||!show.slides.length)throw Error('version');
  if(show.audio){
   const url=URL.createObjectURL(new Blob([new Uint8Array(plain,size+4)],{type:'audio/mpeg'}));
   try{
    show.duration=await probe(url);
    if(show.duration+.2<show.slides[show.slides.length-1].end)throw Error('audio');
   }catch(e){URL.revokeObjectURL(url);throw e}
   show.audio=url;
  }
  return show;
 }
 function view(show){
  current=show;
  el('pair').hidden=true;
  reader=mountReader(show);
  set('issueName',show.title);
  set('info','Слайдов · '+show.slides.length+'   /   '+(show.audio?'С озвучкой':'Только текст'));
  offline()
 }
 function welcome(message=''){
  el('linkControls').hidden=false;
  el('install').hidden=standalone;
  set('headline',standalone?'Подключи iPhone':'Установи суфлёр');
  set('lead',standalone?'Отсканируй второй QR-код на Mac. Этот ключ останется на устройстве.':'');
  if(!standalone)set('scan','Сканировать ключ в браузере');
  status(message)
 }
 const importDeviceKey=raw=>crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);
 async function persist(rec,k,initialBytes){
  const existing=initialBytes?null:await access();
  // Some iOS versions reject CryptoKey in IndexedDB. In that case keep the key
  // bytes inside this installation's local database, never in the URL or cookies.
  if(existing?.localBytes){
   await access({rec,localBytes:existing.localBytes})
  }else{
   try{await access({rec,k})}
   catch(e){
    if(!initialBytes||e.name!=='DataCloneError')throw e;
    await access({rec,localBytes:initialBytes.slice()})
   }
  }
  saved=true;
  try{navigator.storage?.persist?.().catch(()=>{})}catch{}
 }
 async function pair(input){
  if(busy)return;
  const code=input.trim().replace(/^CUE1\./,'').replace(/\s/g,'');
  if(!/^[A-Za-z0-9_-]{43}$/.test(code)){status('Нужен ключ из второго QR-кода.');return}
  busy=true;stopCamera();el('pass').value='';status('Открываю выпуск…');
  el('useKey').disabled=el('scan').disabled=true;
  try{
   const raw=Uint8Array.from(atob(code.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
   const k=await importDeviceKey(raw);
   const rec=await fetchRecord();
   const show=await unpack(rec,k);
   try{await persist(rec,k,raw)}catch{saved=false}finally{raw.fill(0)}
   key=k;view(show);syncMessage('Установлен последний выпуск.','ready');
   if(!saved)reader.notice('Для офлайн-запуска нужно разрешить хранение данных.',6000)
  }catch(e){
   status(e.message==='key'?'Ключ не подходит. Проверь второй код на Mac.':e.message==='audio'?'Не удалось открыть аудио. Попробуй ещё раз.':'Не удалось загрузить выпуск. Проверь соединение и повтори попытку.');
  }finally{busy=false;el('useKey').disabled=el('scan').disabled=false}
 }
 function stopCamera(){
  cameraId++;
  if(stream)stream.getTracks().forEach(t=>t.stop());
  stream=null;el('finder').srcObject=null;el('intro').hidden=false;el('lens').hidden=true;
 }
 async function scan(){
  const id=++cameraId;
  status('');el('lens').hidden=false;el('intro').hidden=true;
  try{
   const cam=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}},audio:false});
   if(id!==cameraId){cam.getTracks().forEach(t=>t.stop());return}
   stream=cam;
   const player=el('finder');player.srcObject=cam;await player.play();
   const cv=document.createElement('canvas'),ctx=cv.getContext('2d',{willReadFrequently:true});
   const side=600;cv.width=cv.height=side;
   function frame(){
    if(cameraId!==id)return;
    const w=player.videoWidth,h=player.videoHeight,m=Math.min(w,h);
    if(m&&player.readyState>=2){
     ctx.drawImage(player,(w-m)/2,(h-m)/2,m,m,0,0,side,side);
     const match=jsQR(ctx.getImageData(0,0,side,side).data,side,side,{inversionAttempts:'dontInvert'});
     if(match&&/^CUE1\.[a-zA-Z0-9_-]{43}$/.test(match.data)){pair(match.data);return}
    }
    setTimeout(frame,150)
   }
   frame()
  }catch{
   if(id!==cameraId)return;
   stopCamera();el('manualInput').hidden=false;status('Нет доступа к камере. Вставь ключ с Mac в поле выше.')
  }
 }
 el('manual').onclick=()=>{el('manualInput').hidden=!el('manualInput').hidden;if(!el('manualInput').hidden)el('pass').focus()};
 el('scan').onclick=scan;el('cancelScan').onclick=stopCamera;
 el('useKey').onclick=()=>pair(el('pass').value);
 el('pass').onkeydown=e=>{if(e.key==='Enter')pair(e.target.value)};
 function syncMessage(text,kind){
  set('syncState',text);el('dot').className=kind||'';
 }
 async function update(manual=false){
  if(!reader||checking||pending||reader.active()||document.hidden)return;
  if(!manual&&Date.now()-lastCheck<3000)return;
  lastCheck=Date.now();checking=true;
  el('checkNow').disabled=true;syncMessage('Проверяем обновления…');
  try{
   const rec=await fetchRecord(current);
   if(!rec){syncMessage('Установлен последний выпуск.','ready');return}
   const show=await unpack(rec,key);
   try{await persist(rec,key)}catch{if(show.audio)URL.revokeObjectURL(show.audio);throw Error('storage')}
   pending=rec;
   if(reader.canSwitch()&&!document.hidden){location.reload();return}
   syncMessage('Новый выпуск загружен. Открой его, когда закончишь дубль.','update');
   set('checkNow','Открыть новый выпуск');
   if(!reader.active()&&!el('issue').open)reader.notice('Новый выпуск готов. Нажми на название слева вверху.',5000);
  }catch(e){
   syncMessage(e.message==='storage'?'Не хватает места для обновления. Сохранена прежняя версия.':
    e.message==='key'?'Новый ключ не совпадает. Сохранена прежняя версия.':
    'Обновление недоступно. Открыта сохранённая версия.');
  }finally{checking=false;el('checkNow').disabled=false}
 }
 el('brand').onclick=()=>{el('issue').showModal();offline();update()};
 el('checkNow').onclick=()=>pending?location.reload():update(true);
 el('closeIssue').onclick=()=>el('issue').close();
 function foreground(){
  if(!reader||document.hidden)return;
  if(pending&&reader.canSwitch()){location.reload();return}
  update()
 }
 window.addEventListener('online',()=>update(true));
 document.addEventListener('visibilitychange',()=>{if(document.hidden)stopCamera();else foreground()});
 window.addEventListener('pageshow',foreground);
 window.addEventListener('pagehide',stopCamera);
 setInterval(()=>{if(reader&&reader.canSwitch())foreground()},90000);
 async function start(){
  if(window.top!==window.self){set('lead','Открой суфлёр отдельно в Safari.');return}
  try{
   db=await openDB();
   const stored=await access();
   if(!stored){welcome();return}
   key=stored.k||await importDeviceKey(stored.localBytes);
   const show=await unpack(stored.rec,key);
   saved=true;view(show);update()
  }catch{welcome('Не удалось открыть локальную копию. Подключи устройство повторно.')}
 }
 start();
})();
