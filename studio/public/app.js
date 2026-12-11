import {shows,sources,takeProgram,defaultFormat,outputFormats} from './scenes.js'
import {sdk,joinCredentials} from './livekit.js'
import {ProgramAudio,startRecording,recordingFormat,faderGain,formatDb} from './record.js'
import {encodeTally} from './signals.js'

const $=id=>document.getElementById(id)
const showIds=Object.keys(shows), sourceIds=['wide','sideline','draft','interview','commentary']
const mixDefaults=()=>Object.fromEntries(sourceIds.map(id=>[id,{muted:id!=='commentary',volume:id==='commentary'?85:70}]))
const activeMix=()=>Object.fromEntries(show.mix.map(id=>[id,mix[id]]))
const store={
  get(key){try{return localStorage.getItem(key)}catch{return null}},
  set(key,value){try{localStorage.setItem(key,value)}catch{}},
}
const presetKey='studio-preset-v2', formatKey='studio-format-v1', mixKey='studio-mix-v1'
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
const solo=new Set()
const videos=new Map(), audios=new Map(), audioSinks=new Map(), cards=new Map(), channels=new Map(), participants=new Map(), meters=new Map()
let room, connection='offline', audio, config, recorder, startedAt=null, saving=false, monitor=false, selectedOrigin=''
let written=0, saveName='', sentTally='', announce=false, wakeLock=null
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
    ch.db.value=muted?'Muted':formatDb(faderGain(volume))
  }
  $('master-fader').value=master
  $('master-db').value=formatDb(faderGain(master))
  $('clear-solo').hidden=solo.size===0
  $('mixer-meta').textContent=solo.size?'Solo is in your headphones only. The recording still gets the full mix.':audio?.context.state==='running'?'Independent of video cuts':'Click anywhere on the desk to start the level meters'
  audio?.sync(audios,activeMix(),{master,solo:[...solo]})
  publishTally()
}
// Camera operators read this from the desk's participant attributes to light their tally.
function publishTally(){
  const local=room?.localParticipant
  if(connection!=='connected'||typeof local?.setAttributes!=='function')return
  const attributes=encodeTally({program:guestIds(program),preview:guestIds(preview),recording:!!recorder,format})
  const key=JSON.stringify(attributes)
  if(key===sentTally)return
  sentTally=key
  local.setAttributes(attributes).catch(()=>{if(sentTally===key)sentTally=''})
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
  ctx.fillStyle='#0c121b';ctx.fillRect(x,y,w,h)
  const video=videos.get(id)?.element
  if(video?.readyState>=2&&video.videoWidth>0){
    const scale=Math.min(w/video.videoWidth,h/video.videoHeight),vw=video.videoWidth*scale,vh=video.videoHeight*scale
    ctx.drawImage(video,x+(w-vw)/2,y+(h-vh)/2,vw,vh);return
  }
  const slate=id==='break';ctx.textAlign='center';ctx.textBaseline='middle'
  ctx.fillStyle=slate?'#f1f4f9':'#a5b3c7'
  ctx.font='650 '+Math.round(w*(slate ? .044 : .037))+'px system-ui'
  ctx.fillText(slate?'Be right back':label(id),x+w/2,y+h*.46,w*.92)
  ctx.fillStyle='#8292ac';ctx.font='500 '+Math.round(w*.024)+'px system-ui'
  ctx.fillText(slate?show.name:participants.has(id)?'Waiting for video':'No feed connected',x+w/2,y+h*.61,w*.92)
}
function draw(canvas,id){
  const ctx=canvas.getContext('2d'),{width:w,height:h}=canvas
  const [main,inset]=composition(id)
  drawSource(ctx,main,0,0,w,h)
  if(inset){const iw=w*.28,ih=iw*9/16,x=w-iw-w*.027,y=h-ih-h*.046
    ctx.strokeStyle='#d9e6f5';ctx.lineWidth=3;ctx.strokeRect(x-2,y-2,iw+4,ih+4);drawSource(ctx,inset,x,y,iw,ih)
  }
}
function frame(now){
  draw($('program'),program);draw($('preview'),preview)
  for(const [id,card] of cards)draw(card.canvas,id)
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
}
$('format').onchange=event=>{
  if(recorder||saving||!Object.hasOwn(outputFormats,event.target.value))return
  format=event.target.value
  store.set(formatKey,format)
  applyOutputFormat();publishTally()
}
$('preset').value=mode
$('preset').onchange=event=>{mode=event.target.value;show=shows[mode];store.set(presetKey,mode);program='break';preview=show.sources[0];buildSources()}
$('connect').onclick=connect
$('record').onclick=record
$('layout').onclick=()=>setPreview('split')
$('take').onclick=take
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
document.addEventListener('keydown',event=>{
  if($('invite-dialog').open||event.repeat||event.altKey||event.metaKey||event.ctrlKey||event.target.closest('button,input,select,a'))return
  if(event.code==='Space'){event.preventDefault();take()}
  if(/^Digit[1-4]$/.test(event.code))setPreview(show.sources[Number(event.code.slice(-1))-1])
})
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&recorder)holdWake(true)})
window.addEventListener('beforeunload',event=>{if(recorder||saving){event.preventDefault();event.returnValue=''}})
setInterval(()=>{
  const seconds=startedAt===null?0:Math.floor((Date.now()-startedAt)/1000)
  $('clock').textContent=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':')
},250)
applyOutputFormat();buildSources();requestAnimationFrame(frame);connect()
