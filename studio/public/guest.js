import {sdk,joinCredentials} from './livekit.js'
import {decodeTally,tallyFor,measure} from './signals.js'
const $=id=>document.getElementById(id), params=new URLSearchParams(location.search)
const role=params.get('role'), invite=params.get('invite')
const names={wide:'Wide Cam',sideline:'Sideline Cam',interview:'Interview Cam',draft:'Draft Board',commentary:'Commentary'}
const screen=role==='draft', valid=Object.hasOwn(names,role)&&!!invite
const touch=matchMedia('(pointer: coarse)'), portrait=matchMedia('(orientation: portrait)')
const qualities={excellent:'Strong signal',good:'Good signal',poor:'Weak signal',lost:'Signal lost'}
let room,busy=false,reconnecting=false,message='',selfTrack,facing=role==='commentary'?'user':'environment',cameras=0,lastTally='off'
let wakeLock=null, meter=null

// The producer desk publishes Program/Preview as its participant attributes.
function desk(){
  let online=false
  for(const participant of room?.remoteParticipants?.values()||[]){
    if(!participant.identity.startsWith('producer-'))continue
    online=true
    const state=decodeTally(participant.attributes)
    if(state)return {online,state}
  }
  return {online,state:null}
}
function statusText({video,mic,tally,online}){
  if(message)return message
  if(reconnecting)return 'Reconnecting… Keep this page open.'
  if(!room)return 'Ready to join. Nothing is shared until you turn it on.'
  if(!video&&!mic)return online?'Connected. Turn on your '+(screen?'screen share':'camera')+' when ready.':'Connected. The producer desk is not online yet, but you can turn on your source.'
  if(tally==='program')return 'You are live on Program. Hold your shot steady.'
  if(tally==='preview')return 'You are on deck. The producer may cut to you next.'
  return 'Sending to Studio. The producer will cut to you when ready.'
}
function refresh(){
  const participant=room?.localParticipant
  const video=!!(screen?participant?.isScreenShareEnabled:participant?.isCameraEnabled)
  const mic=!!participant?.isMicrophoneEnabled
  const {online,state}=desk()
  const tally=room&&video?tallyFor(role,state):'off'
  if(tally==='program'&&lastTally!=='program')navigator.vibrate?.(180)
  lastTally=tally
  $('cam').dataset.tally=tally
  $('tally-chip').hidden=tally==='off'
  $('tally-chip').textContent=tally==='program'?'LIVE':'ON DECK'
  $('rec-chip').hidden=!(room&&state?.recording)
  const quality=participant?.connectionQuality
  $('link-chip').textContent=!room?'Not joined':reconnecting?'Reconnecting…':qualities[quality]||'Connected'
  $('link-chip').dataset.state=!room?'':reconnecting||quality==='lost'?'bad':quality==='poor'?'warn':'good'

  $('join').hidden=!!room||!valid
  $('video').hidden=$('leave').hidden=!room
  $('microphone').hidden=!room||screen
  $('flip').hidden=!room||screen||!video||cameras<2
  $('video').querySelector('span').textContent=video?(screen?'Stop share':'Stop camera'):(screen?'Share screen':'Start camera')
  $('video').classList.toggle('primary',!!room&&!video)
  $('microphone').querySelector('span').textContent=mic?'Mute mic':'Start mic'
  $('microphone').classList.toggle('on',mic)
  for(const id of ['join','video','microphone','flip','leave'])$(id).disabled=busy||reconnecting

  const track=participant&&[...participant.videoTrackPublications.values()].find(p=>p.track&&!p.isMuted)?.track?.mediaStreamTrack
  if(track!==selfTrack){selfTrack=track;$('self').srcObject=track?new MediaStream([track]):null}
  $('self').classList.toggle('mirror',!screen&&facing==='user')
  $('vf-empty').hidden=!!track
  $('vf-empty-text').textContent=!room?names[role]||'Studio':screen?'Screen share is off':'Camera is off'

  const wrongWay=!!(track&&!screen&&touch.matches&&state&&(state.format==='landscape')===portrait.matches)
  $('rotate-hint').hidden=!wrongWay
  $('rotate-text').textContent=state?.format==='portrait'?'Hold your phone upright. The show is 9:16.':'Turn your phone sideways. The show is 16:9.'

  const audioTrack=participant&&[...participant.audioTrackPublications.values()].find(p=>p.track&&!p.isMuted)?.track?.mediaStreamTrack
  watchLevel(audioTrack)
  holdWake(!!room&&(video||mic))
  $('guest-status').textContent=statusText({video,mic,tally,online})
}
function watchLevel(track){
  if(meter?.track===track)return
  if(meter){meter.source.disconnect();cancelAnimationFrame(meter.frame);meter=null}
  $('mic-meter').hidden=!track
  if(!track)return
  try{
    watchLevel.context??=new AudioContext()
    const context=watchLevel.context;context.resume().catch(()=>{})
    const source=context.createMediaStreamSource(new MediaStream([track])), analyser=context.createAnalyser()
    analyser.fftSize=1024;source.connect(analyser)
    const samples=new Float32Array(analyser.fftSize), bar=$('mic-meter').querySelector('.meter')
    let level=0
    const tick=()=>{
      analyser.getFloatTimeDomainData(samples)
      level=Math.max(measure(samples).level,level*.85)
      bar.style.setProperty('--level',level.toFixed(3))
      meter.frame=requestAnimationFrame(tick)
    }
    meter={track,source,frame:0};tick()
  }catch{$('mic-meter').hidden=true}
}
async function holdWake(on){
  try{
    if(on&&(!wakeLock||wakeLock.released)&&navigator.wakeLock&&document.visibilityState==='visible')wakeLock=await navigator.wakeLock.request('screen')
    if(!on&&wakeLock){const lock=wakeLock;wakeLock=null;await lock.release()}
  }catch{wakeLock=null}
}
async function countCameras(){
  try{cameras=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput').length}catch{cameras=0}
}
async function perform(action){
  if(busy)return
  busy=true;message='';refresh()
  try{await action()}catch(err){
    message=err.name==='NotAllowedError'?'Permission was not granted. Check the browser permissions and try again.':err.message
  }finally{busy=false;refresh()}
}
if(valid){
  $('guest-title').textContent=names[role]
  document.title=names[role]+' · Studio'
  $('guest-tip').textContent=screen?'Use a desktop browser and choose the tab you want to share. Your producer chooses when it is recorded.':'Your producer chooses what goes into the recording. You can leave and rejoin with this same link.'
  $('join').onclick=()=>{
    // Create audio inside the tap so mobile browsers allow the mic meter to run.
    try{watchLevel.context??=new AudioContext()}catch{}
    join()
  }
  const join=()=>perform(async()=>{
    if(!window.isSecureContext)throw new Error('Open the HTTPS invite link to access your camera or mic.')
    const credentials=await joinCredentials(role,invite),{Room,RoomEvent}=await sdk(),next=new Room({dynacast:true})
    await next.connect(credentials.url,credentials.token,{autoSubscribe:false})
    room=next
    for(const event of ['LocalTrackPublished','LocalTrackUnpublished','TrackMuted','TrackUnmuted','ParticipantAttributesChanged','ParticipantConnected','ParticipantDisconnected','ConnectionQualityChanged'])next.on(RoomEvent[event],refresh)
    next.on(RoomEvent.Reconnecting,()=>{reconnecting=true;refresh()})
    next.on(RoomEvent.Reconnected,()=>{reconnecting=false;refresh()})
    next.on(RoomEvent.Disconnected,()=>{room=null;reconnecting=false;message='Disconnected from Studio. Tap Join Studio to come back in.';refresh()})
  })
  $('video').onclick=()=>perform(async()=>{
    const participant=room?.localParticipant
    if(!participant)return
    if(screen){if(!navigator.mediaDevices?.getDisplayMedia)throw new Error('Screen sharing needs a supported desktop browser.')
      await participant.setScreenShareEnabled(!participant.isScreenShareEnabled,{audio:true})
    }else{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('Camera capture is not available in this browser.')
      await participant.setCameraEnabled(!participant.isCameraEnabled,{facingMode:facing})
      if(participant.isCameraEnabled)await countCameras()
    }
  })
  $('flip').onclick=()=>perform(async()=>{
    const publication=[...(room?.localParticipant?.videoTrackPublications.values()||[])].find(p=>p.source==='camera'&&p.videoTrack)
    if(!publication)return
    const next=facing==='user'?'environment':'user'
    await publication.videoTrack.restartTrack({facingMode:next})
    facing=next
  })
  $('microphone').onclick=()=>perform(async()=>{const p=room?.localParticipant;if(p)await p.setMicrophoneEnabled(!p.isMicrophoneEnabled)})
  $('leave').onclick=()=>perform(async()=>{await room?.disconnect();room=null;message='You left Studio. Your camera and mic are off. Join again any time with this link.'})
  for(const query of [portrait,touch])query.addEventListener('change',refresh)
  document.addEventListener('visibilitychange',refresh)
}else{message='This invite is invalid. Ask your producer for a fresh link.';$('guest-tip').hidden=true}
refresh()
