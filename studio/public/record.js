export function recordingFormat(MediaRecorderClass){
  return ['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(type=>MediaRecorderClass.isTypeSupported(type))
}
export class ProgramAudio{
  constructor(){
    this.context=new AudioContext()
    this.destination=this.context.createMediaStreamDestination()
    this.monitor=this.context.createGain()
    this.monitor.gain.value=0
    this.monitor.connect(this.context.destination)
    this.tracks=new Map()
  }
  sync(tracks,mix){
    for(const [id,node] of this.tracks){
      if(tracks.get(id)!==node.track){node.input.disconnect();node.gain.disconnect();this.tracks.delete(id)}
    }
    for(const [id,track] of tracks){
      let node=this.tracks.get(id)
      if(!node){
        const input=this.context.createMediaStreamSource(new MediaStream([track]))
        const gain=this.context.createGain()
        gain.gain.value=0
        input.connect(gain);gain.connect(this.destination);gain.connect(this.monitor)
        node={track,input,gain};this.tracks.set(id,node)
      }
      const channel=mix[id]
      node.gain.gain.setTargetAtTime(!channel||channel.muted?0:channel.volume/100,this.context.currentTime,.015)
    }
  }
  stream(){return this.destination.stream}
}
export function startRecording({canvas,audio,writer,mimeType,onDone,onError}){
  const picture=canvas.captureStream(30)
  const stream=new MediaStream([...picture.getVideoTracks(),...audio.getAudioTracks()])
  let recorder
  try{recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:5_000_000,audioBitsPerSecond:128_000})}
  catch(err){picture.getVideoTracks().forEach(track=>track.stop());throw err}
  let queue=Promise.resolve(),failure,finishing=false
  const fail=error=>{failure??=error;if(recorder.state!=='inactive')recorder.stop()}
  recorder.ondataavailable=event=>{
    if(event.data.size&&!failure)queue=queue.then(()=>writer.write(event.data)).catch(fail)
  }
  recorder.onerror=event=>fail(event.error||new Error('The recorder stopped unexpectedly.'))
  recorder.onstop=async ()=>{
    if(finishing)return
    finishing=true
    picture.getVideoTracks().forEach(track=>track.stop())
    try{
      await queue
      await writer.close()
      if(failure)onError(failure);else onDone()
    }catch(err){await writer.abort().catch(()=>{});onError(err)}
  }
  try{recorder.start(1000)}catch(err){picture.getVideoTracks().forEach(track=>track.stop());throw err}
  return recorder
}
