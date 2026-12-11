import test from 'node:test'
import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
import {Readable} from 'node:stream'
import {shows,takeProgram,defaultFormat,outputFormats,normalizeTransform,placeVideo} from '../public/scenes.js'
import {recordingFormat,startRecording,faderGain,formatDb} from '../public/record.js'
import {encodeTally,decodeTally,tallyFor,measure} from '../public/signals.js'
import {defaultSlate,normalizeSlate,formatCountdown,wrapLines,backgrounds} from '../public/slate.js'
import {createSession,makeStudio,signToken} from '../server.mjs'

const claims=token=>JSON.parse(Buffer.from(token.split('.')[1],'base64url'))
test('taking preview switches the Program shot and retains the previous shot in Preview',()=>{
  assert.deepEqual(takeProgram('wide','sideline'),['sideline','wide'])
  assert.deepEqual(shows.draft.split,['draft','commentary'])
})
test('recording output defaults to landscape and supports a full 9:16 portrait canvas',()=>{
  assert.equal(defaultFormat,'landscape')
  assert.deepEqual(outputFormats[defaultFormat],{width:1280,height:720})
  assert.deepEqual(outputFormats.portrait,{width:720,height:1280})
})
test('LiveKit credentials produce short-lived, role-scoped grants',()=>{
  const options={key:'test',secret:'test-secret',room:'test-room',now:100}
  const token=signToken({...options,role:'draft'})
  const [head,body,sig]=token.split('.')
  assert.equal(sig,createHmac('sha256',options.secret).update(head+'.'+body).digest('base64url'))
  assert.equal(claims(token).exp,1000)
  assert.equal(claims(token).video.room,'test-room')
  assert.deepEqual(claims(token).video.canPublishSources,['screen_share','screen_share_audio'])
  assert.equal(claims(signToken({...options,role:'producer'})).video.canPublish,false)
  assert.equal(claims(signToken({...options,role:'producer'})).video.canUpdateOwnMetadata,true)
  assert.equal(claims(token).video.canUpdateOwnMetadata,false)
})
const env={LIVEKIT_URL:'wss://example.test',LIVEKIT_API_KEY:'test',LIVEKIT_API_SECRET:'hidden'}
function request(server,url,{method='GET',body,origin='http://127.0.0.1:4173',host='127.0.0.1:4173',site='same-origin'}={}){
  return new Promise(resolve=>{
    const req=Readable.from(body===undefined?[]:[JSON.stringify(body)])
    Object.assign(req,{url,method,socket:{localPort:4173},headers:{host,origin,'sec-fetch-site':site,'content-type':'application/json'}})
    const res={writeHead(status){this.status=status;this.headersSent=true},end(payload){resolve({status:this.status,body:payload})}}
    server.emit('request',req,res)
  })
}
test('public guest server exposes no producer desk, project configuration or producer token',async()=>{
  const session=createSession(), desk=makeStudio(env,session), guest=makeStudio(env,session,true)
  const options={host:'guest.example',origin:'https://guest.example'}, guestRequest=(url,extra)=>request(guest,url,{...options,...extra})
  assert.match((await request(desk,'/')).body.toString(),/PRODUCER DESK/)
  assert.equal((await request(desk,'/slate.js')).status,200)
  assert.match((await guestRequest('/guest')).body.toString(),/Join Studio/)
  assert.equal((await guestRequest('/signals.js')).status,200)
  for(const path of ['/','/api/config','/app.js','/record.js','/slate.js','/.env'])assert.equal((await guestRequest(path)).status,404)
  const config=JSON.parse((await request(desk,'/api/config')).body)
  assert.ok(!JSON.stringify(config).includes('hidden'))
  const token=(role,invite,extra)=>guestRequest('/api/token',{method:'POST',body:{role,invite},...extra})
  assert.equal((await token('producer')).status,403)
  assert.equal((await token('wide',config.invites.sideline)).status,403)
  assert.equal((await token('wide',config.invites.wide,{site:'cross-site'})).status,403)
  const result=await token('wide',config.invites.wide)
  assert.equal(result.status,200)
  assert.equal(claims(JSON.parse(result.body).token).video.room,session.room)
  assert.deepEqual(claims(JSON.parse(result.body).token).video.canPublishSources,['camera','microphone'])
})
test('recording sends program video and mixed audio to disk in order and stops its own video capture',async()=>{
  const chunks=[], stopped=[], audioTrack={id:'mix'}, videoTrack={id:'program',stop(){stopped.push(this.id)}}
  const oldStream=globalThis.MediaStream, oldRecorder=globalThis.MediaRecorder
  class FakeRecorder{
    static isTypeSupported(type){return type.includes('vp8')}
    constructor(stream){this.stream=stream;this.state='inactive'}
    start(){this.state='recording'}
    stop(){this.state='inactive';this.ondataavailable({data:{size:1,value:'final'}});this.onstop()}
  }
  globalThis.MediaRecorder=FakeRecorder;globalThis.MediaStream=class{constructor(tracks){this.tracks=tracks}}
  try{
    const mimeType=recordingFormat(FakeRecorder)
    assert.equal(mimeType,'video/webm;codecs=vp8,opus')
    const writer={async write(blob){chunks.push(blob.value)},async close(){chunks.push('closed')}}
    const progress=[]
    let recorder
    const completion=new Promise((onDone,onError)=>{recorder=startRecording({canvas:{captureStream:()=>({getVideoTracks:()=>[videoTrack]})},audio:{getAudioTracks:()=>[audioTrack]},writer,mimeType,onDone,onError,onProgress:bytes=>progress.push(bytes)})})
    assert.deepEqual(recorder.stream.tracks,[videoTrack,audioTrack])
    recorder.ondataavailable({data:{size:1,value:'first'}});recorder.stop()
    await completion
    assert.deepEqual(chunks,['first','final','closed'])
    assert.deepEqual(stopped,['program'])
    assert.deepEqual(progress,[1,2])
  }finally{globalThis.MediaStream=oldStream;globalThis.MediaRecorder=oldRecorder}
})
test('tally attributes round-trip so camera operators know when they are live or on deck',()=>{
  const state=decodeTally(encodeTally({program:['wide','commentary'],preview:['sideline'],recording:true,format:'portrait'}))
  assert.deepEqual(state,{program:['wide','commentary'],preview:['sideline'],recording:true,format:'portrait'})
  assert.equal(tallyFor('commentary',state),'program')
  assert.equal(tallyFor('sideline',state),'preview')
  assert.equal(tallyFor('interview',state),'off')
  assert.equal(tallyFor('wide',null),'off')
  assert.deepEqual(decodeTally(encodeTally({})),{program:[],preview:[],recording:false,format:'landscape'})
  assert.equal(decodeTally({}),null)
})
test('meters read dBFS on a -60 to 0 scale and faders show their gain in dB',()=>{
  assert.deepEqual(measure(new Float32Array(64)),{level:0,peak:0,clip:false})
  const full=measure(Float32Array.from({length:64},(_,i)=>i%2?1:-1))
  assert.equal(full.level,1);assert.equal(full.peak,1);assert.equal(full.clip,true)
  const half=measure(Float32Array.from({length:64},(_,i)=>i%2?.5:-.5))
  assert.ok(Math.abs(half.level-(60-6.02)/60)<.001)
  assert.equal(faderGain(100),1);assert.equal(faderGain(0),0);assert.equal(faderGain(50),.25)
  assert.equal(formatDb(1),'0.0 dB');assert.equal(formatDb(.5),'−6.0 dB');assert.equal(formatDb(0),'−∞')
})
test('break slate keeps typed text, rejects bad saved values and formats its countdown',()=>{
  assert.deepEqual(defaultSlate('Turkey Bowl'),{title:'Be right back',subtitle:'Turkey Bowl',background:'midnight',minutes:5,countdownEnd:null})
  const custom=normalizeSlate({title:'Halftime',subtitle:'',background:'field',minutes:12,countdownEnd:5000},'Turkey Bowl')
  assert.deepEqual(custom,{title:'Halftime',subtitle:'',background:'field',minutes:12,countdownEnd:5000})
  const bad=normalizeSlate({title:7,subtitle:'x'.repeat(500),background:'neon',minutes:0,countdownEnd:'soon'},'Draft')
  assert.equal(bad.title,'Be right back');assert.equal(bad.subtitle.length,100);assert.equal(bad.background,'midnight');assert.equal(bad.minutes,5);assert.equal(bad.countdownEnd,null)
  assert.ok(Object.keys(backgrounds).length>=4)
  assert.equal(formatCountdown(299_001),'5:00');assert.equal(formatCountdown(59_000),'0:59');assert.equal(formatCountdown(-5),'0:00');assert.equal(formatCountdown(3_723_000),'1:02:03')
  const width=text=>text.length
  assert.deepEqual(wrapLines(width,'Technical difficulties please stand by',16,2),['Technical','difficulties please stand by'])
  assert.deepEqual(wrapLines(width,'  Be right back ',20,2),['Be right back'])
})
test('camera orientation fits or fills the frame and swaps sides when turned a quarter',()=>{
  assert.deepEqual(placeVideo(1920,1080,720,1280),{width:720,height:405})
  assert.deepEqual(placeVideo(1920,1080,720,1280,{fill:true}),{width:1280*1920/1080,height:1280})
  assert.deepEqual(placeVideo(1920,1080,720,1280,{rotate:90}),{width:1280,height:720})
  assert.deepEqual(placeVideo(1080,1920,1280,720,{rotate:270,fill:true}),{width:720,height:1280})
  assert.deepEqual(normalizeTransform({rotate:45,mirror:'yes',fill:true}),{rotate:0,mirror:false,fill:true})
  assert.deepEqual(normalizeTransform(undefined),{rotate:0,mirror:false,fill:false})
})
