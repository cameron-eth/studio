import {shows,sources,takeProgram,defaultFormat,outputFormats} from './scenes.js'
import {sdk,joinCredentials} from './livekit.js'
import {ProgramAudio,startRecording,recordingFormat} from './record.js'

const $=id=>document.getElementById(id)
const showIds=Object.keys(shows), sourceIds=['wide','sideline','draft','interview','commentary']
const mixDefaults=()=>Object.fromEntries(sourceIds.map(id=>[id,{muted:id!=='commentary',volume:id==='commentary'?85:60}]))
const activeMix=()=>Object.fromEntries(show.mix.map(id=>[id,mix[id]]))
const presetKey='studio-preset-v2'
let mode=localStorage.getItem(presetKey)
if(!showIds.includes(mode))mode='turkey'
const formatKey='studio-format-v1'
let format=localStorage.getItem(formatKey)
if(!Object.hasOwn(outputFormats,format))format=defaultFormat
let show=shows[mode], program='break', preview=show.sources[0], mix=mixDefaults()
const videos=new Map(), audios=new Map(), cards=new Map(), channels=new Map(), participants=new Map()
let room, connection='offline', audio, config, recorder, startedAt=null, saving=false, monitor=false, selectedOrigin=''
const say=message=>$('notice').textContent=message
const label=id=>id==='split'?'Picture in picture':sources[id].name
const composition=id=>id==='split'?show.split:[id]
const canRecord=()=>typeof window.showSaveFilePicker==='function'&&typeof window.MediaRecorder==='function'&&!!recordingFormat(window.MediaRecorder)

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
  $('output-label').textContent=recorder?'Recording':'Recording output'
  document.querySelector('.program-indicator').classList.toggle('active',!!recorder)
  $('record').disabled=saving||(!recorder&&(connection!=='connected'||(videos.size===0&&audios.size===0)||!canRecord()))
  $('record-label').textContent=saving?'Saving…':recorder?'Stop recording':'Record'
  $('record').classList.toggle('active',!!recorder)
  $('clock').classList.toggle('active',!!recorder)
  for(const [id,card] of cards){
    const included=composition(program).includes(id), queued=composition(preview).includes(id)
    card.node.classList.toggle('queued',queued)
    card.node.setAttribute('aria-pressed',String(queued))
    card.tally.hidden=!included
    card.status.textContent=id==='break'?'Slate':videos.has(id)?'Video ready':audios.has(id)?'Audio only':participants.has(id)?'Joined':'Not connected'
    card.status.classList.toggle('ready',videos.has(id)||audios.has(id))
  }
  for(const [id,ch] of channels){
    ch.mute.textContent=mix[id].muted?'Unmute':'Mute'
    ch.mute.classList.toggle('muted',mix[id].muted)
    ch.mute.setAttribute('aria-pressed',String(mix[id].muted))
    ch.status.textContent=audios.has(id)?'Signal available':'No audio'
    ch.output.value=mix[id].volume+'%'
  }
  audio?.sync(audios,activeMix())
}
function setPreview(id){preview=id;refresh()}
function take(){if(program===preview)return;[program,preview]=takeProgram(program,preview);refresh()}
function buildSources(){
  cards.clear();channels.clear();$('sources').replaceChildren();$('mixer').replaceChildren()
  show.sources.forEach((id,i)=>{
    const node=document.createElement('button');node.className='source';node.type='button'
    node.innerHTML='<canvas width="400" height="225" aria-hidden="true"></canvas><span class="number"></span><span class="tally" hidden>PROGRAM</span><span class="source-name"><strong></strong><span class="source-status"></span></span>'
    node.querySelector('.number').textContent=i+1
    node.querySelector('strong').textContent=label(id)
    node.onclick=()=>setPreview(id)
    $('sources').append(node);cards.set(id,{node,canvas:node.querySelector('canvas'),status:node.querySelector('.source-status'),tally:node.querySelector('.tally')})
  })
  const ids=show.mix
  ids.forEach(id=>{
    const node=document.createElement('div');node.className='channel'
    node.innerHTML='<div class="channel-head"><strong></strong><span></span></div><div class="channel-row"><button type="button"></button><input type="range" min="0" max="100"><output></output></div>'
    node.querySelector('strong').textContent=sources[id].audio
    const mute=node.querySelector('button'),range=node.querySelector('input')
    mute.setAttribute('aria-label','Toggle '+sources[id].audio)
    range.setAttribute('aria-label',sources[id].audio+' volume');range.value=mix[id].volume
    mute.onclick=()=>{mix[id].muted=!mix[id].muted;refresh()}
    range.oninput=()=>{mix[id].volume=Number(range.value);refresh()}
    $('mixer').append(node);channels.set(id,{mute,status:node.querySelector('.channel-head span'),output:node.querySelector('output')})
  })
  refresh()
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
function frame(){
  draw($('program'),program);draw($('preview'),preview)
  for(const [id,card] of cards)draw(card.canvas,id)
  requestAnimationFrame(frame)
}
function reconcile(){
  const nextVideo=new Map()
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
  refresh()
}
async function connect(){
  if(connection!=='offline')return
  connection='connecting';refresh();say('Connecting to LiveKit…')
  try{
    const credentials=await joinCredentials('producer')
    const {Room,RoomEvent}=await sdk()
    const next=new Room({adaptiveStream:false,dynacast:true})
    await next.connect(credentials.url,credentials.token);room=next;connection='connected'
    for(const event of ['TrackSubscribed','TrackUnsubscribed','ParticipantConnected','ParticipantDisconnected','TrackMuted','TrackUnmuted'])next.on(RoomEvent[event],reconcile)
    next.on(RoomEvent.Reconnecting,()=>{connection='reconnecting';say('Reconnecting to LiveKit…');refresh()})
    next.on(RoomEvent.Reconnected,()=>{connection='connected';say('LiveKit reconnected.');reconcile()})
    next.on(RoomEvent.Disconnected,()=>{room=null;connection='offline';say('LiveKit disconnected. Reconnect the desk to restore feeds.');reconcile()})
    say(canRecord()?'Ready for guests. Copy a source link to bring in a feed.':'Use desktop Chrome or Edge to record to disk.');reconcile()
  }catch(err){connection='offline';say(err.message);refresh()}
}
async function prepareAudio(){
  audio??=new ProgramAudio()
  await audio.context.resume()
  audio.sync(audios,activeMix())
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
      recorder=null;saving=false;startedAt=null
      say(error?'Recording stopped: '+error.message:'Recording saved to '+save.name+'.');refresh()
    }
    recorder=startRecording({canvas:$('program'),audio:audio.stream(),writer,mimeType:recordingFormat(MediaRecorder),onDone:()=>done(),onError:done})
    startedAt=Date.now();say('Recording Program and the audio mix to '+save.name+'. Keep this tab visible.')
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
  $('share-note').textContent=origin===location.origin?'These links are for this computer only. Start Studio with npm run share to invite external devices.':'Send each guest their own link. It grants access to that source during this Studio session.'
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
  localStorage.setItem(formatKey,format)
  applyOutputFormat()
}
$('preset').value=mode
$('preset').onchange=event=>{mode=event.target.value;show=shows[mode];localStorage.setItem(presetKey,mode);program='break';preview=show.sources[0];buildSources()}
$('connect').onclick=connect
$('record').onclick=record
$('layout').onclick=()=>setPreview('split')
$('take').onclick=take
$('monitor').onclick=async()=>{
  try{await prepareAudio();monitor=!monitor;audio.monitor.gain.value=monitor?1:0;$('monitor').setAttribute('aria-pressed',String(monitor));$('monitor').textContent=monitor?'Mute monitor':'Monitor audio'}catch(err){say(err.message)}
}
$('invites').onclick=async()=>{
  $('invite-dialog').showModal();$('share-note').textContent='Loading source links…'
  try{const res=await fetch('/api/config');if(!res.ok)throw new Error('Could not load guest invites.');config=await res.json();$('guest-origin').value=selectedOrigin||config.guestOrigin||'';inviteList()}catch(err){$('invite-notice').textContent=err.message}
}
$('guest-origin').oninput=event=>{selectedOrigin=event.target.value;inviteList()}
document.addEventListener('keydown',event=>{
  if($('invite-dialog').open||event.repeat||event.altKey||event.metaKey||event.ctrlKey||event.target.closest('button,input,select,a'))return
  if(event.code==='Space'){event.preventDefault();take()}
  if(/^Digit[1-4]$/.test(event.code))setPreview(show.sources[Number(event.code.slice(-1))-1])
})
window.addEventListener('beforeunload',event=>{if(recorder||saving){event.preventDefault();event.returnValue=''}})
setInterval(()=>{
  const seconds=startedAt===null?0:Math.floor((Date.now()-startedAt)/1000)
  $('clock').textContent=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':')
},250)
applyOutputFormat();buildSources();requestAnimationFrame(frame);connect()
