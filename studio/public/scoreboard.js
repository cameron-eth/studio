// Scoreboard and game clock. Studio's server holds the one true state and applies every change in order,
// so the producer and a remote scorekeeper can both update it without overwriting each other.

export const teams=['home','away']
export const periodChoices=['1st','2nd','3rd','4th','Half','OT','Final']
export const scoreSteps=[-1,1,2,3,6]
const maxClock=10*3600_000

export function defaultScoreboard(){
  return {
    rev:0,
    home:{name:'Home',score:0,color:'#3b82f6'},
    away:{name:'Away',score:0,color:'#ef4444'},
    period:'1st',possession:null,showScore:false,showClock:false,
    clock:{running:false,base:12*60_000,anchor:0,direction:'down',preset:12*60_000},
  }
}
export function clockValue(clock,now){
  if(!clock.running)return clock.base
  const elapsed=Math.max(0,now-clock.anchor)
  return clock.direction==='down'?Math.max(0,clock.base-elapsed):Math.min(maxClock,clock.base+elapsed)
}
// 12:00, 1:02:03, and tenths under a minute (42.7) like a broadcast clock.
export function formatClock(ms){
  const value=Math.max(0,ms)
  if(value<60_000){const tenths=Math.floor(value/100);return Math.floor(tenths/10)+'.'+tenths%10}
  const total=Math.floor(value/1000),h=Math.floor(total/3600),m=Math.floor(total/60)%60,s=total%60
  return (h?h+':'+String(m).padStart(2,'0'):String(m))+':'+String(s).padStart(2,'0')
}

const text=(value,max)=>typeof value==='string'?value.replace(/[\u0000-\u001f]/g,'').slice(0,max):null
const isTeam=team=>teams.includes(team)
const fail=message=>{throw Object.assign(new Error(message),{status:400})}
function stopAt(clock,now){return {...clock,running:false,base:clockValue(clock,now),anchor:now}}

// Returns the next state; never mutates. Throws a 400 error for anything invalid.
export function applyScoreOp(state,op,now){
  if(!op||typeof op!=='object')fail('Invalid scoreboard change.')
  const next=structuredClone(state)
  switch(op.type){
    case 'score':{
      if(!isTeam(op.team)||!Number.isInteger(op.delta)||Math.abs(op.delta)>99)fail('Invalid score change.')
      next[op.team].score=Math.min(999,Math.max(0,next[op.team].score+op.delta));break
    }
    case 'team':{
      if(!isTeam(op.team))fail('Unknown team.')
      if(op.name!==undefined){const name=text(op.name,20);if(name===null)fail('Invalid team name.');next[op.team].name=name}
      if(op.color!==undefined){if(typeof op.color!=='string'||!/^#[0-9a-f]{6}$/i.test(op.color))fail('Invalid team color.');next[op.team].color=op.color.toLowerCase()}
      break
    }
    case 'period':{const period=text(op.value,12);if(period===null)fail('Invalid period.');next.period=period;break}
    case 'possession':{if(op.team!==null&&!isTeam(op.team))fail('Unknown team.');next.possession=op.team;break}
    case 'show':{
      if(op.score!==undefined){if(typeof op.score!=='boolean')fail('Invalid setting.');next.showScore=op.score}
      if(op.clock!==undefined){if(typeof op.clock!=='boolean')fail('Invalid setting.');next.showClock=op.clock}
      break
    }
    case 'reset-scores':{for(const team of teams)next[team].score=0;next.possession=null;break}
    case 'clock':{
      const clock=next.clock
      if(op.action==='start'){if(!clock.running&&!(clock.direction==='down'&&clock.base<=0)){clock.running=true;clock.anchor=now}}
      else if(op.action==='stop'){if(clock.running)next.clock=stopAt(clock,now)}
      else if(op.action==='reset'){next.clock={...clock,running:false,anchor:now,base:clock.direction==='down'?clock.preset:0}}
      else if(op.action==='set'){
        if(!Number.isInteger(op.ms)||op.ms<0||op.ms>maxClock)fail('Invalid clock time.')
        next.clock={...clock,running:false,anchor:now,preset:op.ms,base:op.ms}
      }
      else if(op.action==='adjust'){
        if(!Number.isInteger(op.ms)||Math.abs(op.ms)>3600_000)fail('Invalid clock change.')
        next.clock={...clock,anchor:now,base:Math.min(maxClock,Math.max(0,clockValue(clock,now)+op.ms))}
      }
      else if(op.action==='direction'){
        if(!['up','down'].includes(op.direction))fail('Invalid clock direction.')
        next.clock={...clock,direction:op.direction,running:false,anchor:now,base:op.direction==='down'?clock.preset:0}
      }
      else fail('Invalid clock action.')
      break
    }
    default:fail('Unknown scoreboard change.')
  }
  next.rev=state.rev+1
  return next
}
// Rebuild a saved scoreboard (after a Studio restart). The clock comes back stopped at its saved time.
export function restoreScoreboard(saved,now){
  const base=defaultScoreboard()
  if(!saved||typeof saved!=='object')return base
  let state={...base,rev:1}
  const tryOp=op=>{try{state=applyScoreOp(state,op,now)}catch{}}
  for(const team of teams){
    tryOp({type:'team',team,name:saved[team]?.name,color:saved[team]?.color})
    const score=saved[team]?.score
    if(Number.isInteger(score))state[team].score=Math.min(999,Math.max(0,score))
  }
  tryOp({type:'period',value:saved.period})
  tryOp({type:'possession',team:saved.possession??null})
  tryOp({type:'show',score:saved.showScore,clock:saved.showClock})
  const clock=saved.clock
  if(clock&&['up','down'].includes(clock.direction))tryOp({type:'clock',action:'direction',direction:clock.direction})
  if(Number.isInteger(clock?.preset))tryOp({type:'clock',action:'set',ms:Math.min(maxClock,Math.max(0,clock.preset))})
  if(Number.isFinite(clock?.base))state.clock.base=Math.min(maxClock,Math.max(0,Math.round(clockValue(clock,now))))
  state.clock.running=false;state.clock.anchor=now
  state.rev=Math.max(1,Number.isInteger(saved.rev)?saved.rev:1)
  return state
}

// Score bug, top-left of the frame (top-centre in a tall frame). Returns the bottom edge so other tags can sit below it.
// Draws the score bug and returns its rectangle (or null). `align` is left, right or center;
// `top` moves it down, e.g. below a picture-in-picture box it would otherwise cover.
export function drawScorebug(ctx,state,now,width,height,{align=null,top=null,measureOnly=false}={}){
  if(!state||(!state.showScore&&!state.showClock))return null
  const tall=height>width, unit=Math.min(width,height*1.6), size=Math.max(10,unit*.03), margin=Math.min(width,height)*.04
  const font=(weight,px)=>weight+' '+Math.round(px)+'px Geist,system-ui,-apple-system,"Segoe UI",sans-serif'
  const mono=(weight,px)=>weight+' '+Math.round(px)+'px "Geist Mono",ui-monospace,Menlo,monospace'
  const h=size*2.3, pad=size*.8
  const segments=[]
  ctx.save()
  if(state.showScore)for(const team of teams){
    ctx.font=font(600,size);const name=(state[team].name||team).toUpperCase();const nameW=Math.min(ctx.measureText(name).width,size*7)
    ctx.font=mono(700,size*1.2);const scoreW=Math.max(ctx.measureText(String(state[team].score)).width,size*1.3)
    segments.push({kind:'team',team,name,nameW,scoreW,w:pad*2+size*.3+nameW+size*.9+scoreW+(state.possession===team?size*.7:0)})
  }
  if(state.showClock){
    const parts=[state.period,formatClock(clockValue(state.clock,now))].filter(Boolean)
    ctx.font=mono(600,size*1.05)
    const w=parts.reduce((sum,part)=>sum+ctx.measureText(part).width,0)+(parts.length>1?size*1.2:0)
    segments.push({kind:'clock',parts,w:w+pad*2})
  }
  const total=segments.reduce((sum,s)=>sum+s.w,0)
  const side=align||(tall?'center':'left')
  const left=side==='center'?(width-total)/2:side==='right'?width-margin-total:margin
  let x=left
  const y=top??margin
  if(measureOnly){ctx.restore();return {x:left,y,w:total,h}}
  ctx.shadowColor='#0008';ctx.shadowBlur=size*.7
  ctx.beginPath();if(ctx.roundRect)ctx.roundRect(x,y,total,h,size*.35);else ctx.rect(x,y,total,h)
  ctx.fillStyle='#09090be8';ctx.fill();ctx.shadowBlur=0
  ctx.textBaseline='middle'
  const cy=y+h/2+size*.04
  segments.forEach((s,i)=>{
    if(i){ctx.fillStyle='#ffffff26';ctx.fillRect(x,y+h*.2,1,h*.6)}
    if(s.kind==='team'){
      const team=state[s.team]
      ctx.fillStyle=team.color;ctx.fillRect(x+pad*.6,y+h*.22,size*.22,h*.56)
      let tx=x+pad+size*.3
      ctx.font=font(600,size);ctx.fillStyle='#e4e4e7';ctx.textAlign='left';ctx.fillText(s.name,tx,cy,s.nameW);tx+=s.nameW
      if(state.possession===s.team){ctx.fillStyle='#fbbf24';ctx.beginPath();ctx.arc(tx+size*.45,cy-size*.05,size*.2,0,Math.PI*2);ctx.fill();tx+=size*.7}
      ctx.font=mono(700,size*1.2);ctx.fillStyle='#fafafa';ctx.textAlign='right';ctx.fillText(String(team.score),x+s.w-pad,cy)
    }else{
      ctx.font=mono(600,size*1.05);ctx.textAlign='left'
      let tx=x+pad
      s.parts.forEach((part,j)=>{
        ctx.fillStyle=j===s.parts.length-1?'#fafafa':'#a1a1aa'
        ctx.fillText(part,tx,cy);tx+=ctx.measureText(part).width+size*1.2
      })
    }
    x+=s.w
  })
  ctx.restore()
  return {x:left,y,w:total,h}
}
