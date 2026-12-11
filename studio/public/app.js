import {shows,sources,takeProgram,defaultFormat,outputFormats,defaultTransform,normalizeTransform,placeVideo} from './scenes.js'
import {sdk,joinCredentials} from './livekit.js'
import {ProgramAudio,startRecording,recordingFormat,faderGain,formatDb} from './record.js'
import {encodeTally} from './signals.js'
import {backgrounds,quickTitles,defaultSlate,normalizeSlate,drawSlate} from './slate.js'

const $=id=>document.getElementById(id)
const showIds=Object.keys(shows), sourceIds=['wide','sideline','draft','interview','commentary']
const mixDefaults=()=>Object.fromEntries(sourceIds.map(id=>[id,{muted:id!=='commentary',volume:id==='commentary'?85:70}]))
const activeMix=()=>Object.fromEntries(show.mix.map(id=>[id,mix[id]]))
const store={
  get(key){try{return localStorage.getItem(key)}catch{return null}},
  set(key,value){try{localStorage.setItem(key,value);return true}catch{return false}},
  remove(key){try{localStorage.removeItem(key)}catch{}},
}
const presetKey='studio-preset-v2', formatKey='studio-format-v1', mixKey='studio-mix-v1', slateKey='studio-slate-v1', slateImageKey=id=>'studio-slate-image-v1-'+id
let mode=store.get(presetKey)
if(!showIds.includes(mode))mode='turkey'
let format=store.get(formatKey)
if(!Object.hasOwn(outputFormats,format))format=defaultFormat
let show=shows[mode], program='break', preview=show.sources[0], mix=mixDefaults(), master=100
try{
  const saved=JSON.parse(store.get(mixKey)||'null')
  for(const id of sourceIds){
    const channel=saved?.mix?.[id]
    if(channel&&typeof channel.muted==='boolean'&&Number.isFinite(channel.volume))mix[id]={muted:channel.muted,volume:Math.min(100,Math.max(0,channel.volume))}
  }
  if(Number.isFinite(saved?.master))master=Math.min(100,Math.max(0,saved.master))
}catch{}
const transformKey='studio-transforms-v1'
const transforms={}
try{const saved=JSON.parse(store.get(transformKey)||'{}');for(const id of sourceIds)transforms[id]=normalizeTransform(saved?.[id])}catch{for(const id of sourceIds)transforms[id]={...defaultTransform}}
let popout=null
let slates={}
try{const saved=JSON.parse(store.get(slateKey)||'{}');if(saved&&typeof saved==='object')slates=saved}catch{}
let slate=defaultSlate(), slateImage=null
const solo=new Set()
const videos=new Map(), audios=new Map(), audioSinks=new Map(), cards=new Map(), channels=new Map(), participants=new Map(), meters=new Map()
let room, connection='offline', audio, config, recorder, startedAt=null, saving=false, monitor=false, selectedOrigin=''
let written=0, saveName='', sentTally='', tallyRetryAt=0, announce=false, wakeLock=null
const say=message=>$('notice').textContent=message
const label=id=>id==='split'?'Picture in picture':sources[id].name
const composition=id=>id==='split'?show.split:[id]
const guestIds=id=>composition(id).filter(source=>sourceIds.includes(source))
const canRecord=()=>typeof window.showSaveFilePicker==='function'&&typeof window.MediaRecorder==='function'&&!!recordingFormat(window.MediaRecorder)
const saveMix=()=>store.set(mixKey,JSON.stringify({mix,master}))
const megabytes=bytes=>(bytes/1_000_000).toFixed(bytes<10_000_000?1:0)+' MB'

function sourceStatus(id){
  if(id==='break')return 'Slate'
  const participant=participants.get(id)
  if(!participant)return 'Not connected'
  if(['poor','lost'].includes(participant.connectionQuality))return 'Weak signal'
  return videos.has(id)?'Video ready':audios.has(id)?'Audio only':'Joined'
}
function refresh(){
  $('room-status').textContent=connection==='connected'?'LiveKit connected':connection==='connecting'?'Connecting…':connection==='reconnecting'?'Reconnecting…':'Offline'
  $('room-status').classList.toggle('online',connection==='connected')
  $('connect').hidden=connection!=='offline'
  $('program-name').textContent=label(program)
  $('preview-name').textContent=label(preview)
  const target=orientTarget()
  $('source-tools').hidden=!target
  if(target){
    const t=transforms[target]
    $('rotate-label').textContent=t.rotate+'°'
    $('rotate').setAttribute('aria-label','Rotate '+label(target)+', now '+t.rotate+' degrees')
    $('mirror').setAttribute('aria-pressed',String(t.mirror))
    $('fill').setAttribute('aria-pressed',String(t.fill));$('fill').textContent=t.fill?'Fill':'Fit'
  }
  $('layout').setAttribute('aria-pressed',String(preview==='split'))
  $('take').disabled=program===preview
  $('preset').disabled=$('format').disabled=!!recorder||saving
  const sourceCount=show.sources.filter(id=>participants.has(id)).length
  $('source-count').textContent=sourceCount+' of '+(show.sources.length-1)+' connected'
  $('output-label').textContent=recorder?'Recording · '+megabytes(written)+' · '+saveName:'Recording output'
  document.querySelector('.program').classList.toggle('recording',!!recorder)
  document.querySelector('.program-indicator').classList.toggle('active',!!recorder)
  $('record').disabled=saving||(!recorder&&(connection!=='connected'||(videos.size===0&&audios.size===0)||!canRecord()))
  $('record-label').textContent=saving?'Saving…':recorder?'Stop recording':'Record'
  $('record').classList.toggle('active',!!recorder)
  $('clock').classList.toggle('active',!!recorder)
  for(const [id,card] of cards){
    const included=composition(program).includes(id), queued=composition(preview).includes(id)
    card.node.classList.toggle('queued',queued)
    card.node.classList.toggle('live',included)
    card.node.setAttribute('aria-pressed',String(queued))
    card.tally.hidden=!included
    const status=sourceStatus(id)
    card.status.textContent=status
    card.status.classList.toggle('ready',videos.has(id)||audios.has(id))
    card.status.classList.toggle('warn',status==='Weak signal')
  }
  for(const [id,ch] of channels){
    const {muted,volume}=mix[id], soloed=solo.has(id)
    ch.mute.classList.toggle('on',muted);ch.mute.setAttribute('aria-pressed',String(muted))
    ch.solo.classList.toggle('on',soloed);ch.solo.setAttribute('aria-pressed',String(soloed))
    ch.node.classList.toggle('muted',muted)
    ch.node.classList.toggle('soloed',soloed)
    ch.node.classList.toggle('no-signal',!audios.has(id))
    if(document.activeElement!==ch.fader)ch.fader.value=volume
    ch.fader.style.setProperty('--fill',volume+'%')
    ch.db.value=muted?'Muted':formatDb(faderGain(volume))
  }
  $('master-fader').value=master
  $('master-fader').style.setProperty('--fill',master+'%')
  $('master-db').value=formatDb(faderGain(master))
  $('clear-solo').hidden=solo.size===0
  $('mixer-meta').textContent=solo.size?'Solo is in your headphones only. The recording still gets the full mix.':audio?.context.state==='running'?'Independent of video cuts':'Click anywhere on the desk to start the level meters'
  audio?.sync(audios,activeMix(),{master,solo:[...solo]})
  refreshSlateEditor()
  publishTally()
}
// Camera operators read this from the desk's participant attributes to light their tally.
function publishTally(){
  const local=room?.localParticipant
  if(connection!=='connected'||typeof local?.setAttributes!=='function')return
  const attributes=encodeTally({program:guestIds(program),preview:guestIds(preview),recording:!!recorder,format})
  const key=JSON.stringify(attributes)
  if(key===sentTally||Date.now()<tallyRetryAt)return
  sentTally=key
  local.setAttributes(attributes).catch(()=>{
    if(sentTally!==key)return
    sentTally='';tallyRetryAt=Date.now()+5000
    setTimeout(publishTally,5100)
  })
}
// Orientation tools act on the camera cued in Preview.
function orientTarget(){return preview!=='split'&&sourceIds.includes(preview)?preview:null}
function orient(change){
  const id=orientTarget()
  if(!id)return
  transforms[id]=normalizeTransform({...transforms[id],...change(transforms[id])})
  store.set(transformKey,JSON.stringify(transforms));refresh()
}
function openPopout(){
  if(popout&&!popout.win.closed){popout.win.focus();return}
  const win=window.open('','studio-program','popup,width=1024,height=600')
  if(!win){say('Allow pop-ups for this page to open Program in its own window.');return}
  const stream=$('program').captureStream(30), doc=win.document
  doc.title='Studio · Program'
  doc.body.style.cssText='margin:0;height:100vh;background:#000;overflow:hidden;cursor:none'
  const video=doc.createElement('video')
  video.muted=true;video.autoplay=true;video.playsInline=true
  video.style.cssText='display:block;width:100%;height:100%;object-fit:contain'
  video.title='Double-click for full screen'
  video.ondblclick=()=>doc.fullscreenElement?doc.exitFullscreen():video.requestFullscreen?.()
  video.srcObject=stream;doc.body.replaceChildren(video);video.play().catch(()=>{})
  win.addEventListener('pagehide',()=>{stream.getTracks().forEach(track=>track.stop());if(popout?.win===win)popout=null})
  popout={win,stream}
}
function setPreview(id){preview=id;refresh()}
function take(){if(program===preview)return;[program,preview]=takeProgram(program,preview);refresh()}
function meterMarkup(){return '<div class="meter"><i></i><b></b><em class="clip"></em></div>'}
function buildSources(){
  cards.clear();channels.clear();solo.clear();$('sources').replaceChildren();$('mixer').replaceChildren()
  for(const id of [...meters.keys()])if(id!=='master')meters.delete(id)
  show.sources.forEach((id,i)=>{
    const node=document.createElement('button');node.className='source';node.type='button'
    node.title='Click to cue in Preview. Double-click to take live.'
    node.innerHTML='<canvas width="400" height="225" aria-hidden="true"></canvas><span class="number"></span><span class="tally" hidden>PROGRAM</span><span class="source-name"><strong></strong><span class="source-status"></span></span>'
    node.querySelector('.number').textContent=i+1
    node.querySelector('strong').textContent=label(id)
    node.onclick=()=>setPreview(id)
    node.ondblclick=()=>{setPreview(id);take()}
    $('sources').append(node);cards.set(id,{node,canvas:node.querySelector('canvas'),status:node.querySelector('.source-status'),tally:node.querySelector('.tally')})
  })
  for(const id of show.mix){
    const node=document.createElement('div');node.className='strip'
    node.innerHTML='<div class="strip-head"><strong></strong><span class="strip-source"></span></div><div class="strip-body">'+meterMarkup()+'<input class="fader" type="range" min="0" max="100"></div><output class="db"></output><div class="strip-buttons"><button type="button" class="mute">Mute</button><button type="button" class="solo">Solo</button></div><span class="strip-status"></span>'
    const name=sources[id].audio
    node.querySelector('strong').textContent=name
    node.querySelector('.strip-source').textContent=sources[id].name+' feed'
    const mute=node.querySelector('.mute'),soloButton=node.querySelector('.solo'),fader=node.querySelector('.fader')
    mute.setAttribute('aria-label','Mute '+name);soloButton.setAttribute('aria-label','Solo '+name+' in monitor')
    fader.setAttribute('aria-label',name+' volume');fader.value=mix[id].volume
    mute.onclick=()=>{mix[id].muted=!mix[id].muted;saveMix();refresh()}
    soloButton.onclick=async()=>{
      if(solo.has(id))solo.delete(id);else solo.add(id)
      if(solo.size&&!monitor)await setMonitor(true)
      refresh()
    }
    fader.oninput=()=>{mix[id].volume=Number(fader.value);saveMix();refresh()}
    fader.ondblclick=()=>{mix[id].volume=mixDefaults()[id].volume;fader.value=mix[id].volume;saveMix();refresh()}
    $('mixer').append(node)
    channels.set(id,{node,mute,solo:soloButton,fader,db:node.querySelector('.db')})
    meters.set(id,meterState(node.querySelector('.meter'),node.querySelector('.strip-status'),id))
  }
  refresh()
}
function meterState(element,status,id){return {element,status,id,level:0,peak:0,peakAt:0,clipAt:-1e4,signalAt:-1e4,text:''}}
function paintMeter(meter,reading,now){
  const level=reading?.level??0, peak=reading?.peak??0
  meter.level=Math.max(level,meter.level*.86)
  if(peak>=meter.peak){meter.peak=peak;meter.peakAt=now}
  else if(now-meter.peakAt>1000)meter.peak=Math.max(peak,meter.peak-.012)
  if(reading?.clip)meter.clipAt=now
  if(level>.2)meter.signalAt=now
  meter.element.style.setProperty('--level',meter.level.toFixed(3))
  meter.element.style.setProperty('--peak',meter.peak.toFixed(3))
  meter.element.classList.toggle('clipping',now-meter.clipAt<1500)
  if(!meter.status)return
  const text=!audios.has(meter.id)?'No audio':audio?.context.state!=='running'?'Signal available':now-meter.signalAt<1500?'Live signal':'Silent'
  if(text!==meter.text){meter.text=text;meter.status.textContent=text;meter.status.dataset.state=text==='Live signal'?'live':text==='Silent'?'silent':''}
}
function drawSource(ctx,id,x,y,w,h){
  ctx.fillStyle='#09090b';ctx.fillRect(x,y,w,h)
  const video=videos.get(id)?.element
  if(video?.readyState>=2&&video.videoWidth>0){
    const t=transforms[id]||defaultTransform, {width:vw,height:vh}=placeVideo(video.videoWidth,video.videoHeight,w,h,t)
    ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip()
    ctx.translate(x+w/2,y+h/2);if(t.rotate)ctx.rotate(t.rotate*Math.PI/180);if(t.mirror)ctx.scale(-1,1)
    ctx.drawImage(video,-vw/2,-vh/2,vw,vh);ctx.restore();return
  }
  if(id==='break'){drawSlate(ctx,slate,slateImage,x,y,w,h);return}
  ctx.textAlign='center';ctx.textBaseline='middle'
  ctx.fillStyle='#a1a1aa';ctx.font='600 '+Math.round(w*.037)+'px Geist,system-ui'
  ctx.fillText(label(id),x+w/2,y+h*.46,w*.92)
  ctx.fillStyle='#71717a';ctx.font='500 '+Math.round(w*.024)+'px Geist,system-ui'
  ctx.fillText(participants.has(id)?'Waiting for video':'No feed connected',x+w/2,y+h*.61,w*.92)
}
function draw(canvas,id){
  const ctx=canvas.getContext('2d'),{width:w,height:h}=canvas
  const [main,inset]=composition(id)
  drawSource(ctx,main,0,0,w,h)
  if(inset){const iw=w*.28,ih=iw*9/16,x=w-iw-w*.027,y=h-ih-h*.046
    ctx.strokeStyle='#fafafa';ctx.lineWidth=3;ctx.strokeRect(x-2,y-2,iw+4,ih+4);drawSource(ctx,inset,x,y,iw,ih)
  }
}
function frame(now){
  draw($('program'),program);draw($('preview'),preview)
  for(const [id,card] of cards)draw(card.canvas,id)
  if($('slate-dialog').open){const canvas=$('slate-preview');drawSlate(canvas.getContext('2d'),slate,slateImage,0,0,canvas.width,canvas.height)}
  const levels=audio?.levels()
  for(const [id,meter] of meters)paintMeter(meter,levels?.get(id),now)
  requestAnimationFrame(frame)
}
function reconcile(){
  const nextVideo=new Map(), before=new Set(participants.keys())
  participants.clear();audios.clear()
  for(const [id,participant] of room?.remoteParticipants||[]){
    if(!sourceIds.includes(id))continue
    participants.set(id,participant)
    for(const pub of participant.trackPublications.values()){
      if(!pub.track?.mediaStreamTrack||pub.isMuted)continue
      if(pub.track.kind==='video')nextVideo.set(id,pub.track.mediaStreamTrack)
      if(pub.track.kind==='audio')audios.set(id,pub.track.mediaStreamTrack)
    }
  }
  for(const [id,entry] of videos)if(nextVideo.get(id)!==entry.track){entry.element.srcObject=null;entry.element.remove();videos.delete(id)}
  for(const [id,track] of nextVideo)if(!videos.has(id)){
    const element=document.createElement('video');element.muted=true;element.playsInline=true;element.autoplay=true
    element.className='media-input';element.setAttribute('aria-hidden','true');document.body.append(element)
    element.srcObject=new MediaStream([track]);element.play().catch(()=>{});videos.set(id,{element,track})
  }
  // Chrome only feeds remote WebRTC audio into Web Audio while the stream is also attached to a media element.
  for(const [id,entry] of audioSinks)if(audios.get(id)!==entry.track){entry.element.srcObject=null;entry.element.remove();audioSinks.delete(id)}
  for(const [id,track] of audios)if(!audioSinks.has(id)){
    const element=document.createElement('audio');element.muted=true;element.autoplay=true
    element.className='media-input';element.setAttribute('aria-hidden','true');document.body.append(element)
    element.srcObject=new MediaStream([track]);element.play().catch(()=>{});audioSinks.set(id,{element,track})
  }
  if(announce){
    const onShow=id=>show.sources.includes(id)
    const left=[...before].filter(id=>!participants.has(id)&&onShow(id)), joined=[...participants.keys()].filter(id=>!before.has(id)&&onShow(id))
    const live=left.find(id=>composition(program).includes(id))
    if(live)say(label(live)+' dropped while on Program. Its slot shows a placeholder until it rejoins with the same link.')
    else if(left.length)say(left.map(label).join(' and ')+' left. The same invite link still works to rejoin.')
    else if(joined.length)say(joined.map(label).join(' and ')+' joined.')
  }
  refresh()
}
async function connect(){
  if(connection!=='offline')return
  connection='connecting';refresh();say('Connecting to LiveKit…')
  try{
    const credentials=await joinCredentials('producer')
    const {Room,RoomEvent}=await sdk()
    const next=new Room({adaptiveStream:false,dynacast:true})
    await next.connect(credentials.url,credentials.token);room=next;connection='connected';sentTally=''
    for(const event of ['TrackSubscribed','TrackUnsubscribed','ParticipantConnected','ParticipantDisconnected','TrackMuted','TrackUnmuted'])next.on(RoomEvent[event],reconcile)
    next.on(RoomEvent.ConnectionQualityChanged,refresh)
    next.on(RoomEvent.Reconnecting,()=>{connection='reconnecting';say('Reconnecting to LiveKit…');refresh()})
    next.on(RoomEvent.Reconnected,()=>{connection='connected';sentTally='';say('LiveKit reconnected.');reconcile()})
    next.on(RoomEvent.Disconnected,()=>{room=null;connection='offline';announce=false;say('LiveKit disconnected. Reconnect the desk to restore feeds.');reconcile()})
    say(canRecord()?'Ready for guests. Copy a source link to bring in a feed.':'Use desktop Chrome or Edge to record to disk.');reconcile();announce=true
  }catch(err){connection='offline';say(err.message);refresh()}
}
async function prepareAudio(){
  audio??=new ProgramAudio()
  await audio.context.resume()
  refresh()
}
async function setMonitor(on){
  try{
    await prepareAudio();monitor=on;audio.monitor.gain.value=monitor?1:0
    $('monitor').setAttribute('aria-pressed',String(monitor));$('monitor').querySelector('span').textContent=monitor?'Monitoring':'Monitor audio'
  }catch(err){say(err.message)}
}
async function holdWake(on){
  try{
    if(on&&(!wakeLock||wakeLock.released)&&navigator.wakeLock)wakeLock=await navigator.wakeLock.request('screen')
    if(!on&&wakeLock){const lock=wakeLock;wakeLock=null;await lock.release()}
  }catch{wakeLock=null}
}
async function record(){
  if(saving)return
  if(recorder){saving=true;refresh();say('Finishing the recording…');recorder.stop();return}
  let writer
  saving=true;refresh()
  try{
    const stem=show.name.toLowerCase().replaceAll(' ','-')
    const save=await window.showSaveFilePicker({suggestedName:stem+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.webm',types:[{description:'Studio recording',accept:{'video/webm':['.webm']}}]})
    await prepareAudio()
    writer=await save.createWritable();draw($('program'),program)
    function done(error){
      recorder=null;saving=false;startedAt=null;holdWake(false)
      say(error?'Recording stopped: '+error.message:'Recording saved to '+save.name+' ('+megabytes(written)+').');refresh()
    }
    written=0;saveName=save.name
    recorder=startRecording({canvas:$('program'),audio:audio.stream(),writer,mimeType:recordingFormat(MediaRecorder),onDone:()=>done(),onError:done,onProgress:bytes=>{written=bytes;if(recorder)$('output-label').textContent='Recording · '+megabytes(written)+' · '+saveName}})
    startedAt=Date.now();holdWake(true);say('Recording Program and the audio mix to '+save.name+'. Keep this tab visible.')
  }catch(err){if(writer)await writer.abort().catch(()=>{});if(err.name!=='AbortError')say('Could not start recording: '+err.message)}
  finally{saving=false;refresh()}
}
function originFor(value){
  if(!value.trim())return location.origin
  const parsed=new URL(value.trim())
  if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.pathname!=='/'||parsed.search||parsed.hash)throw new Error('Use the HTTPS origin for the guest tunnel.')
  return parsed.origin
}
function inviteList(){
  $('invite-list').replaceChildren();$('invite-notice').textContent=''
  let origin
  try{origin=originFor($('guest-origin').value)}catch(err){$('invite-notice').textContent=err.message;return}
  $('share-note').textContent=origin===location.origin?'These links are for this computer only. Start Studio with npm run share to invite external devices.':'Send each guest their own link. It works for this whole Studio session, so guests can leave and rejoin with it.'
  if(!config?.invites)return
  for(const id of show.sources.filter(id=>id!=='break')){
    const row=document.createElement('div'), name=document.createElement('strong'), copy=document.createElement('button'), open=document.createElement('a')
    const url=new URL('/guest',origin);url.search=new URLSearchParams({role:id,invite:config.invites[id]})
    name.textContent=label(id);copy.textContent='Copy link'
    open.textContent='Open';open.href=url.href;open.target='_blank';open.rel='noopener noreferrer'
    copy.onclick=async()=>{try{await navigator.clipboard.writeText(url.href);$('invite-notice').textContent=label(id)+' link copied.'}catch{$('invite-notice').textContent='Copy the address from the open link.'}}
    row.className='invite-row';row.append(name,copy,open);$('invite-list').append(row)
  }
}
function applyOutputFormat(){
  const {width,height}=outputFormats[format]
  document.querySelector('.desk-shell').dataset.format=format
  $('format').value=format
  $('program-resolution').textContent=width+' × '+height
  for(const id of ['program','preview']){
    const canvas=$(id)
    canvas.width=width;canvas.height=height
    draw(canvas,id==='program'?program:preview)
  }
  $('slate-preview').width=Math.round(width/2);$('slate-preview').height=Math.round(height/2)
}
$('format').onchange=event=>{
  if(recorder||saving||!Object.hasOwn(outputFormats,event.target.value))return
  format=event.target.value
  store.set(formatKey,format)
  applyOutputFormat();publishTally()
}
$('preset').value=mode
$('preset').onchange=event=>{mode=event.target.value;show=shows[mode];store.set(presetKey,mode);program='break';preview=show.sources[0];loadSlate();buildSources()}
$('connect').onclick=connect
$('record').onclick=record
$('layout').onclick=()=>setPreview('split')
$('take').onclick=take
$('rotate').onclick=()=>orient(t=>({rotate:(t.rotate+90)%360}))
$('mirror').onclick=()=>orient(t=>({mirror:!t.mirror}))
$('fill').onclick=()=>orient(t=>({fill:!t.fill}))
$('popout').onclick=openPopout
$('fullscreen').onclick=()=>{
  const stage=document.querySelector('.program .monitor-stage')
  if(document.fullscreenElement)document.exitFullscreen();else stage.requestFullscreen?.().catch(err=>say('Could not go full screen: '+err.message))
}
window.addEventListener('pagehide',()=>popout?.win.close())
$('monitor').onclick=()=>setMonitor(!monitor)
$('clear-solo').onclick=()=>{solo.clear();refresh()}
$('master-fader').oninput=event=>{master=Number(event.target.value);saveMix();refresh()}
$('master-fader').ondblclick=()=>{master=100;saveMix();refresh()}
meters.set('master',meterState($('master-meter'),null,'master'))
$('invites').onclick=async()=>{
  $('invite-dialog').showModal();$('share-note').textContent='Loading source links…'
  try{const res=await fetch('/api/config');if(!res.ok)throw new Error('Could not load guest invites.');config=await res.json();$('guest-origin').value=selectedOrigin||config.guestOrigin||'';inviteList()}catch(err){$('invite-notice').textContent=err.message}
}
$('guest-origin').oninput=event=>{selectedOrigin=event.target.value;inviteList()}
// Browsers keep audio suspended until the first gesture; start the meters on it.
for(const type of ['pointerdown','keydown'])document.addEventListener(type,()=>{prepareAudio().catch(()=>{})},{once:true,capture:true})
// Space always takes and 1–4 always cue, even when a button has focus. Otherwise Space would press the
// focused button, and right after clicking Record that would stop the recording. Enter still presses buttons.
const shortcutsOff=event=>$('invite-dialog').open||$('slate-dialog').open||event.altKey||event.metaKey||event.ctrlKey||!!event.target.closest('input:not([type=range]),select,textarea,[contenteditable]')
document.addEventListener('keydown',event=>{
  if(shortcutsOff(event))return
  if(event.code==='Space'){event.preventDefault();if(!event.repeat)take();return}
  if(!event.repeat&&/^Digit[1-4]$/.test(event.code))setPreview(show.sources[Number(event.code.slice(-1))-1])
})
document.addEventListener('keyup',event=>{if(event.code==='Space'&&!shortcutsOff(event))event.preventDefault()})
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&recorder)holdWake(true)})
window.addEventListener('beforeunload',event=>{if(recorder||saving){event.preventDefault();event.returnValue=''}})
setInterval(()=>{
  const seconds=startedAt===null?0:Math.floor((Date.now()-startedAt)/1000)
  $('clock').textContent=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':')
},250)
// Break slate editor
function loadSlate(){
  slate=normalizeSlate(slates[mode],show.name)
  slateImage=null
  const data=store.get(slateImageKey(mode))
  if(data){const image=new Image();image.src=data;slateImage=image}
  fillSlateForm()
}
function saveSlate(){slates[mode]=slate;store.set(slateKey,JSON.stringify(slates));refreshSlateEditor()}
function fillSlateForm(){
  $('slate-title').value=slate.title
  $('slate-subtitle').value=slate.subtitle
  $('slate-minutes').value=slate.minutes
  refreshSlateEditor()
}
function refreshSlateEditor(){
  const running=Number.isFinite(slate.countdownEnd)
  $('slate-countdown').textContent=running?'Stop countdown':'Start countdown'
  $('slate-countdown').setAttribute('aria-pressed',String(running))
  $('slate-clear-image').hidden=!slateImage
  for(const swatch of $('slate-swatches').children){
    const on=!slateImage&&swatch.dataset.background===slate.background
    swatch.setAttribute('aria-checked',String(on));swatch.tabIndex=on||(!!slateImage&&swatch===$('slate-swatches').firstElementChild)?0:-1
  }
  for(const chip of $('slate-quick').children)chip.setAttribute('aria-pressed',String(chip.textContent===slate.title))
  $('slate-onair').hidden=program!=='break'
  $('slate-take').disabled=program==='break'
  $('slate-take').textContent=program==='break'?'Slate is on Program':'Take slate live'
}
async function setSlateImage(file){
  if(!file)return
  if(!file.type.startsWith('image/'))throw new Error('Choose an image file.')
  const url=URL.createObjectURL(file)
  try{
    const source=new Image();source.src=url;await source.decode()
    const scale=Math.min(1,1920/source.naturalWidth,1920/source.naturalHeight)
    const canvas=document.createElement('canvas');canvas.width=Math.round(source.naturalWidth*scale);canvas.height=Math.round(source.naturalHeight*scale)
    canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height)
    const data=canvas.toDataURL('image/jpeg',.86)
    const image=new Image();image.src=data;await image.decode()
    slateImage=image
    if(!store.set(slateImageKey(mode),data))say('The slate image is on Program but too large to remember after a reload.')
  }finally{URL.revokeObjectURL(url)}
  refreshSlateEditor()
}
for(const title of quickTitles){
  const chip=document.createElement('button');chip.type='button';chip.className='quick';chip.textContent=title
  chip.onclick=()=>{slate.title=title;$('slate-title').value=title;saveSlate()}
  $('slate-quick').append(chip)
}
for(const [key,bg] of Object.entries(backgrounds)){
  const swatch=document.createElement('button');swatch.type='button';swatch.className='swatch';swatch.dataset.background=key
  swatch.setAttribute('role','radio');swatch.setAttribute('aria-label',bg.name);swatch.title=bg.name
  swatch.style.background='radial-gradient(circle at 50% 30%,'+bg.from+','+bg.to+')'
  swatch.onclick=()=>{
    slate.background=key
    if(slateImage){slateImage=null;store.remove(slateImageKey(mode))}
    saveSlate()
  }
  $('slate-swatches').append(swatch)
}
$('slate-swatches').onkeydown=event=>{
  const step={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[event.key]
  if(!step)return
  event.preventDefault()
  const keys=Object.keys(backgrounds), next=keys[(keys.indexOf(slate.background)+step+keys.length)%keys.length]
  $('slate-swatches').querySelector('[data-background='+next+']').click()
  $('slate-swatches').querySelector('[data-background='+next+']').focus()
}
$('slate-title').oninput=event=>{slate.title=event.target.value;saveSlate()}
$('slate-subtitle').oninput=event=>{slate.subtitle=event.target.value;saveSlate()}
$('slate-minutes').onchange=event=>{
  const minutes=Math.round(Number(event.target.value))
  slate.minutes=Number.isFinite(minutes)?Math.min(180,Math.max(1,minutes)):5
  event.target.value=slate.minutes;saveSlate()
}
$('slate-countdown').onclick=()=>{
  slate.countdownEnd=Number.isFinite(slate.countdownEnd)?null:Date.now()+slate.minutes*60_000
  saveSlate()
}
$('slate-image').onchange=async event=>{
  try{await setSlateImage(event.target.files[0])}catch(err){say('Could not use that image: '+err.message)}
  event.target.value=''
}
$('slate-clear-image').onclick=()=>{slateImage=null;store.remove(slateImageKey(mode));refreshSlateEditor()}
$('slate-reset').onclick=()=>{slate=defaultSlate(show.name);slateImage=null;store.remove(slateImageKey(mode));saveSlate();fillSlateForm()}
$('slate-take').onclick=()=>{setPreview('break');take()}
$('edit-slate').onclick=()=>{fillSlateForm();$('slate-dialog').showModal();$('slate-title').focus();$('slate-title').select()}

applyOutputFormat();loadSlate();buildSources();requestAnimationFrame(frame);connect()
