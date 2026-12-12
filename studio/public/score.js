import {mountScoreControls,serverOffset} from './score-ui.js'
const $=id=>document.getElementById(id), invite=new URLSearchParams(location.search).get('invite')||''
let offset=0, rev=-1, failures=0
let statusTimer
const status=(message,clearAfter=0)=>{clearTimeout(statusTimer);$('keeper-status').textContent=message;if(clearAfter)statusTimer=setTimeout(()=>status(''),clearAfter)}
const ready=''
function sync(state,ok){
  if(ok&&$('sync').dataset.state==='bad')status(ready)
  $('sync').textContent=ok?'Synced':'Offline'
  $('sync').dataset.state=ok?'good':'bad'
}
async function call(method,body){
  const sentAt=Date.now()
  const response=await fetch('/api/score',{method,cache:'no-store',headers:{'Content-Type':'application/json','X-Studio-Invite':invite},body:body&&JSON.stringify({...body,invite})})
  const data=await response.json().catch(()=>({}))
  if(!response.ok)throw Object.assign(new Error(data.error||'Studio could not update the scoreboard.'),{status:response.status})
  offset=serverOffset(sentAt,Date.now(),data.now)
  if(data.state.rev!==rev){rev=data.state.rev;controls.update(data.state,offset)}
  failures=0;sync(data.state,true)
  return data.state
}
const controls=mountScoreControls($('controls'),{
  send:op=>call('POST',{op}),
  onError:err=>{if(err.status===403)stop();status(err.message,err.status===403?0:5000)}
})
let timer
function stop(){clearTimeout(timer);sync(null,false)}
async function poll(){
  try{await call('GET')}
  catch(err){
    failures++;sync(null,false)
    if(err.status===403){status(err.message+' Ask your producer for a fresh scorekeeper link.');$('controls').hidden=true;return}
    if(failures>2)status('Cannot reach Studio. Retrying…')
  }
  timer=setTimeout(poll,failures?2000:1000)
}
if(!invite){status('This scorekeeper link is incomplete. Ask your producer for a fresh link.');$('controls').hidden=true;sync(null,false)}
else poll()
