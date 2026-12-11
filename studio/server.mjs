import { createServer } from 'node:http'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { loadEnvFile } from 'node:process'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { applyScoreOp, defaultScoreboard, restoreScoreboard } from './public/scoreboard.js'

const staticTypes={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8'}
const common={'/styles.css':'styles.css','/livekit.js':'livekit.js','/signals.js':'signals.js','/scoreboard.js':'scoreboard.js','/score-ui.js':'score-ui.js'}
const deskFiles={...common,'/':'index.html','/app.js':'app.js','/record.js':'record.js','/scenes.js':'scenes.js','/slate.js':'slate.js','/layouts.js':'layouts.js'}
const guestFiles={...common,'/guest':'guest.html','/guest.js':'guest.js','/score':'score.html','/score.js':'score.js'}
const roles={wide:['camera','microphone'],sideline:['camera','microphone'],interview:['camera','microphone'],commentary:['camera','microphone'],draft:['screen_share','screen_share_audio']}
const labels={wide:'Wide Cam',sideline:'Sideline Cam',interview:'Interview Cam',commentary:'Commentary',draft:'Draft Board'}
export function signToken({key,secret,role,room,now=Math.floor(Date.now()/1000)}){
  if(role!=='producer'&&!Object.hasOwn(roles,role))throw new Error('Unknown role')
  const producer=role==='producer'
  const part=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
  const unsigned=part({alg:'HS256',typ:'JWT'})+'.'+part({iss:key,sub:producer?'producer-'+randomBytes(5).toString('hex'):role,nbf:now-5,exp:now+900,name:producer?'Producer':labels[role],video:{room,roomJoin:true,canPublish:!producer,canSubscribe:producer||role==='commentary',canPublishData:false,canUpdateOwnMetadata:producer,...(!producer&&{canPublishSources:roles[role]})}})
  return unsigned+'.'+createHmac('sha256',secret).update(unsigned).digest('base64url')
}
export function createSession(){
  // The scorekeeper invite only opens the scoreboard. It never gets a LiveKit token.
  const invites=Object.fromEntries([...Object.keys(roles),'scorekeeper'].map(role=>[role,randomBytes(24).toString('base64url')]))
  return {room:'studio-'+randomBytes(12).toString('hex'),invites,guestOrigin:'',scoreboard:defaultScoreboard()}
}
export function makeStudio(env=process.env,session=createSession(),publicGuest=false){
  const staticFiles=publicGuest?guestFiles:{...deskFiles,...guestFiles}
  const configured=!!(env.LIVEKIT_URL&&env.LIVEKIT_API_KEY&&env.LIVEKIT_API_SECRET)
  return createServer(async(req,res)=>{
    const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))}
    try{
      const port=req.socket.localPort
      const hosts=['localhost:'+port,'127.0.0.1:'+port]
      if(!publicGuest&&!hosts.includes(req.headers.host)){reply(403,{error:'The producer desk is local only.'});return}
      const url=new URL(req.url,'http://localhost:'+port)
      if(url.pathname.startsWith('/api/')){
        const origin=req.headers.origin
        if(req.headers['sec-fetch-site']==='cross-site'||(!publicGuest&&origin&&!hosts.some(host=>origin==='http://'+host))){
          reply(403,{error:'Cross-site request rejected.'});return
        }
        if(req.method==='GET'&&url.pathname==='/api/config'&&!publicGuest){reply(200,{configured,invites:session.invites,guestOrigin:session.guestOrigin});return}
        const validInvite=(role,invite)=>{
          const expected=Object.hasOwn(session.invites,role)?Buffer.from(session.invites[role]):null
          const candidate=typeof invite==='string'?Buffer.from(invite):null
          return !!expected&&!!candidate&&expected.length===candidate.length&&timingSafeEqual(expected,candidate)
        }
        const badInvite=()=>reply(403,{error:'This invite is invalid or Studio was restarted.'})
        const readJson=async()=>{
          if(!String(req.headers['content-type']).startsWith('application/json')){reply(415,{error:'Expected JSON.'});return}
          let raw=''
          for await(const chunk of req){raw+=chunk;if(raw.length>4096){reply(413,{error:'Request too large.'});return}}
          let body;try{body=JSON.parse(raw)}catch{reply(400,{error:'Invalid JSON.'});return}
          if(!body||typeof body!=='object'){reply(400,{error:'Invalid request.'});return}
          return body
        }
        if(url.pathname==='/api/score'){
          // The desk is local only. Anyone reaching the public guest server needs the scorekeeper invite.
          if(req.method==='GET'){
            if(publicGuest&&!validInvite('scorekeeper',req.headers['x-studio-invite'])){badInvite();return}
            reply(200,{state:session.scoreboard,now:Date.now()});return
          }
          if(req.method!=='POST'){reply(405,{error:'Method not allowed.'});return}
          const body=await readJson()
          if(!body)return
          if(publicGuest&&!validInvite('scorekeeper',body.invite)){badInvite();return}
          const now=Date.now()
          if(body.op?.type==='restore'){
            if(publicGuest){reply(403,{error:'Only the producer desk can restore the scoreboard.'});return}
            if(session.scoreboard.rev!==0){reply(409,{error:'The scoreboard is already in use.',state:session.scoreboard,now});return}
            session.scoreboard=restoreScoreboard(body.op.state,now)
          }else{
            try{session.scoreboard=applyScoreOp(session.scoreboard,body.op,now)}
            catch(err){if(err.status===400){reply(400,{error:err.message});return}throw err}
          }
          reply(200,{state:session.scoreboard,now});return
        }
        if(req.method!=='POST'||url.pathname!=='/api/token'){reply(404,{error:'Not found.'});return}
        const body=await readJson()
        if(!body)return
        const {role,invite}=body
        if(role==='producer'&&publicGuest){reply(403,{error:'Guest links cannot access the producer desk.'});return}
        if(role!=='producer'&&(!Object.hasOwn(roles,role)||!validInvite(role,invite))){badInvite();return}
        if(!configured){reply(503,{error:'LiveKit is not configured on the Studio computer.'});return}
        reply(200,{url:env.LIVEKIT_URL,token:signToken({key:env.LIVEKIT_API_KEY,secret:env.LIVEKIT_API_SECRET,role,room:session.room})});return
      }
      const file=Object.hasOwn(staticFiles,url.pathname)?staticFiles[url.pathname]:null
      if(!file||!['GET','HEAD'].includes(req.method)){reply(404,{error:publicGuest?'Open the full invite link from your producer.':'Not found.'});return}
      const content=await readFile(new URL('./public/'+file,import.meta.url))
      res.writeHead(200,{'Content-Type':staticTypes[file.split('.').pop()],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'})
      res.end(req.method==='HEAD'?undefined:content)
    }catch{if(!res.headersSent)reply(500,{error:'Studio could not complete the request.'});else res.end()}
  })
}
function run(){
  try{loadEnvFile()}catch(e){if(e.code!=='ENOENT')throw e}
  const session=createSession(), port=Number(process.env.PORT||4173), guestPort=Number(process.env.GUEST_PORT||4174)
  const share=process.argv.includes('--share')
  const desk=makeStudio(process.env,session), guests=makeStudio(process.env,session,true)
  let tunnel, ending=false
  function stop(code){
    if(ending)return
    ending=true
    tunnel?.kill()
    desk.close();guests.close()
    process.exitCode=code
  }
  const fail=error=>{console.error('Could not start Studio:',error.message);stop(1)}
  const started=server=>server.on('error',fail)
  process.on('SIGINT',()=>stop(0));process.on('SIGTERM',()=>stop(0))
  started(desk).listen(port,'127.0.0.1',()=>console.log('Producer desk: http://127.0.0.1:'+port))
  started(guests).listen(guestPort,'127.0.0.1',()=>{
    console.log('Guest endpoint: http://127.0.0.1:'+guestPort)
    if(!share)return
    tunnel=spawn('cloudflared',['tunnel','--url','http://127.0.0.1:'+guestPort],{stdio:['ignore','pipe','pipe']})
    let output=''
    for(const stream of [tunnel.stdout,tunnel.stderr])stream.on('data',chunk=>{
      output=(output+chunk).slice(-4096)
      const link=output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)
      if(link&&!session.guestOrigin){
        session.guestOrigin=link[0]
        console.log('Guest sharing ready. Copy invites in the producer desk.')
      }
    })
    tunnel.on('error',e=>console.error('Could not start the guest tunnel:',e.message,'Local Studio is still running.'))
    tunnel.on('exit',()=>{session.guestOrigin='';if(!ending)console.error('Guest tunnel stopped. Local Studio is still running.')})
  })
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run()
