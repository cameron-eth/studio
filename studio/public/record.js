import {measure} from './signals.js'

export function recordingFormat(MediaRecorderClass){
  return ['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(type=>MediaRecorderClass.isTypeSupported(type))
}

// Faders travel 0–100. A squared curve gives finer control near unity, like a console fader.
export const faderGain=position=>Math.min(1,Math.max(0,position/100))**2
export function formatDb(gain){
  if(gain<=0)return '−∞'
  const db=20*Math.log10(gain)
  return (db>-0.05?'0.0':db.toFixed(1).replace('-','−'))+' dB'
}

// Channel graph:
//   input ─┬─ meter (pre-fader)
//          ├─ fader ─ master ─┬─ recording destination
//          │                  ├─ master meter
//          │                  └─ mixFeed ─ monitor
//          └─ cue ──────────────────────── monitor   (solo, pre-fader)
// Solo only changes what the producer hears. The recording always gets the master mix.
export class ProgramAudio{
  constructor(){
    this.context=new AudioContext()
    this.destination=this.context.createMediaStreamDestination()
    this.monitor=this.context.createGain()
    this.monitor.gain.value=0
    this.monitor.connect(this.context.destination)
    this.master=this.context.createGain()
    this.masterMeter=this.analyser()
    this.mixFeed=this.context.createGain()
    this.master.connect(this.destination);this.master.connect(this.masterMeter);this.master.connect(this.mixFeed)
    this.mixFeed.connect(this.monitor)
    this.tracks=new Map()
    this.samples=new Float32Array(this.masterMeter.fftSize)
  }
  analyser(){const node=this.context.createAnalyser();node.fftSize=1024;node.smoothingTimeConstant=0;return node}
  ramp(param,value){param.setTargetAtTime(value,this.context.currentTime,.015)}
  sync(tracks,mix,{master=100,solo=[]}={}){
    for(const [id,node] of this.tracks){
      if(tracks.get(id)!==node.track){for(const part of [node.input,node.fader,node.cue,node.meter])part.disconnect();this.tracks.delete(id)}
    }
    const soloing=solo.length>0
    for(const [id,track] of tracks){
      let node=this.tracks.get(id)
      if(!node){
        const input=this.context.createMediaStreamSource(new MediaStream([track]))
        const fader=this.context.createGain(),cue=this.context.createGain(),meter=this.analyser()
        fader.gain.value=0;cue.gain.value=0
        input.connect(meter);input.connect(fader);input.connect(cue)
        fader.connect(this.master);cue.connect(this.monitor)
        node={track,input,fader,cue,meter};this.tracks.set(id,node)
      }
      const channel=mix[id]
      this.ramp(node.fader.gain,!channel||channel.muted?0:faderGain(channel.volume))
      this.ramp(node.cue.gain,solo.includes(id)?1:0)
    }
    this.ramp(this.master.gain,faderGain(master))
    this.ramp(this.mixFeed.gain,soloing?0:1)
  }
  read(analyser){
    analyser.getFloatTimeDomainData(this.samples)
    return measure(this.samples)
  }
  levels(){
    const levels=new Map()
    if(this.context.state!=='running')return levels
    for(const [id,node] of this.tracks)levels.set(id,this.read(node.meter))
    levels.set('master',this.read(this.masterMeter))
    return levels
  }
  stream(){return this.destination.stream}
}

export function startRecording({canvas,audio,writer,mimeType,onDone,onError,onProgress=()=>{}}){
  const picture=canvas.captureStream(30)
  const stream=new MediaStream([...picture.getVideoTracks(),...audio.getAudioTracks()])
  let recorder
  try{recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:5_000_000,audioBitsPerSecond:128_000})}
  catch(err){picture.getVideoTracks().forEach(track=>track.stop());throw err}
  let queue=Promise.resolve(),failure,finishing=false,written=0
  const fail=error=>{failure??=error;if(recorder.state!=='inactive')recorder.stop()}
  recorder.ondataavailable=event=>{
    if(event.data.size&&!failure)queue=queue.then(async()=>{await writer.write(event.data);written+=event.data.size;onProgress(written)}).catch(fail)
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
