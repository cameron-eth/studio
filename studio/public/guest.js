import {sdk,joinCredentials} from './livekit.js'
const $=id=>document.getElementById(id), params=new URLSearchParams(location.search)
const role=params.get('role'), invite=params.get('invite')
const names={wide:'Wide Cam',sideline:'Sideline Cam',interview:'Interview Cam',draft:'Draft Board',commentary:'Commentary'}
const screen=role==='draft', valid=Object.hasOwn(names,role)&&!!invite
let room,busy=false,reconnecting=false,message='',selfTrack
function refresh(){
  const participant=room?.localParticipant
  const video=screen?participant?.isScreenShareEnabled:participant?.isCameraEnabled
  const mic=participant?.isMicrophoneEnabled
  $('join').hidden=!!room||!valid
  $('video').hidden=$('leave').hidden=!room
  $('microphone').hidden=!room||screen
  $('video').textContent=video?(screen?'Stop sharing':'Stop camera'):(screen?'Share screen':'Start camera')
  $('microphone').textContent=mic?'Mute mic':'Start mic'
  for(const id of ['join','video','microphone','leave'])$(id).disabled=busy||reconnecting
  const track=participant&&[...participant.videoTrackPublications.values()].find(p=>p.track&&!p.isMuted)?.track?.mediaStreamTrack
  if(track!==selfTrack){selfTrack=track;$('self').srcObject=track?new MediaStream([track]):null}
  $('guest-preview').hidden=!track
  $('guest-status').textContent=message||(reconnecting?'Reconnecting…':room?video||mic?'Sending to Studio':'Connected. Turn on your source when ready.':'Ready to join. Nothing is shared until you turn it on.')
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
  $('guest-tip').textContent=screen?'Use a desktop browser and choose the tab you want to share. Your producer chooses when it is recorded.':'Your producer chooses what goes into the recording.'
  $('join').onclick=()=>perform(async()=>{
    if(!window.isSecureContext)throw new Error('Open the HTTPS invite link to access your camera or mic.')
    const credentials=await joinCredentials(role,invite),{Room,RoomEvent}=await sdk(),next=new Room({dynacast:true})
    await next.connect(credentials.url,credentials.token,{autoSubscribe:false})
    room=next
    for(const event of ['LocalTrackPublished','LocalTrackUnpublished','TrackMuted','TrackUnmuted'])next.on(RoomEvent[event],refresh)
    next.on(RoomEvent.Reconnecting,()=>{reconnecting=true;refresh()})
    next.on(RoomEvent.Reconnected,()=>{reconnecting=false;refresh()})
    next.on(RoomEvent.Disconnected,()=>{room=null;reconnecting=false;message='Disconnected from Studio. Join again to resume.';refresh()})
  })
  $('video').onclick=()=>perform(async()=>{
    const participant=room?.localParticipant
    if(!participant)return
    if(screen){if(!navigator.mediaDevices?.getDisplayMedia)throw new Error('Screen sharing needs a supported desktop browser.')
      await participant.setScreenShareEnabled(!participant.isScreenShareEnabled,{audio:true})
    }else{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('Camera capture is not available in this browser.')
      await participant.setCameraEnabled(!participant.isCameraEnabled,{facingMode:role==='commentary'?'user':'environment'})
    }
  })
  $('microphone').onclick=()=>perform(async()=>{const p=room?.localParticipant;if(p)await p.setMicrophoneEnabled(!p.isMicrophoneEnabled)})
  $('leave').onclick=()=>perform(async()=>{await room?.disconnect();room=null;message='You left Studio. Your camera and mic are off.'})
}else{message='This invite is invalid. Ask your producer for a fresh link.';$('guest-tip').hidden=true}
refresh()
