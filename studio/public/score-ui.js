// Score and clock controls, shared by the producer desk and the scorekeeper page.
// Layout: a scoreboard summary on top, one big pad of point buttons per team, the clock controls,
// and the one-time setup (names, colors, clock length) tucked into a collapsible section.
import {teams,periodChoices,clockValue,formatClock} from './scoreboard.js'

// A touchdown with the extra point is +7; +1 and +2 cover the rest.
const points=[7,1,2]
const undoWindow=20_000

const boardTeam=team=>`
  <div class="sb-team" data-team="${team}">
    <span class="sb-name"></span>
    <output class="sb-score" aria-live="polite">0</output>
    <span class="sb-has-ball">● Ball</span>
  </div>`
const pad=team=>`
  <div class="sb-pad" data-team="${team}" style="grid-area:${team}">
    <div class="sb-pad-name"></div>
    <div class="sb-points">${points.map(n=>`<button type="button" data-delta="${n}" class="${n===7?'sb-big':''}" aria-label="Add ${n}">+${n}</button>`).join('')}</div>
    <div class="sb-pad-foot">
      <button type="button" class="sb-ball" aria-pressed="false">Has ball</button>
      <button type="button" class="sb-minus" data-delta="-1" aria-label="Take away 1">−1</button>
    </div>
  </div>`
const setupTeam=team=>`
  <div class="sb-setup-team" data-team="${team}">
    <input type="color" class="sb-color" aria-label="${team==='home'?'Home':'Away'} team color">
    <input class="sb-name-input" maxlength="20" autocomplete="off" enterkeyhint="done" aria-label="${team==='home'?'Home':'Away'} team name" placeholder="${team==='home'?'Home':'Away'} team">
  </div>`

export function mountScoreControls(root,{send,onError=()=>{}}){
  root.classList.add('sb')
  root.innerHTML=`<div class="sb-grid">
  <div class="sb-board" style="grid-area:board">
    ${boardTeam('home')}
    <div class="sb-game"><div class="sb-clock" role="timer" aria-label="Game clock">12:00</div><div class="sb-period-label"></div></div>
    ${boardTeam('away')}
  </div>
  ${pad('home')}
  <div class="sb-clock-controls" style="grid-area:clock">
    <button type="button" class="sb-start">Start clock</button>
    <div class="sb-adjust">
      ${[-10,-1,1,10].map(s=>`<button type="button" data-adjust="${s*1000}">${s<0?'−'+Math.abs(s):'+'+s}s</button>`).join('')}
      <button type="button" class="sb-reset-clock">Reset</button>
    </div>
    <div class="sb-period">
      <button type="button" class="sb-period-prev" aria-label="Previous period">‹</button>
      <div><small>Period</small><strong class="sb-period-value"></strong></div>
      <button type="button" class="sb-period-next" aria-label="Next period">›</button>
    </div>
  </div>
  ${pad('away')}
  <div class="sb-undo-row" style="grid-area:undo"><button type="button" class="sb-undo" hidden></button><span class="sb-hint">Tap a team's buttons to add points.</span></div>
  <div class="sb-live" style="grid-area:live">
    <span>Show on stream</span>
    <label><button type="button" role="switch" class="switch sb-show-score" aria-checked="false"></button>Score</label>
    <label><button type="button" role="switch" class="switch sb-show-clock" aria-checked="false"></button>Clock</label>
  </div>
  <details class="sb-setup" style="grid-area:setup">
    <summary>Teams and clock setup</summary>
    <div class="sb-setup-body">
      <section><h3>Teams</h3>${setupTeam('home')}${setupTeam('away')}</section>
      <section><h3>Clock</h3>
        <div class="sb-setup-line"><input class="sb-minutes" type="number" min="0" max="600" step="0.5" inputmode="decimal" aria-label="Clock length in minutes"><span>minutes</span><button type="button" class="sb-set-clock">Set clock</button></div>
        <div class="tabs sb-direction" role="radiogroup" aria-label="Clock direction"><button type="button" data-direction="down" role="radio">Count down</button><button type="button" data-direction="up" role="radio">Count up</button></div>
      </section>
      <section><h3>Period name</h3><input class="sb-period-input" maxlength="12" autocomplete="off" enterkeyhint="done" placeholder="e.g. 1st, Half, OT"></section>
      <button type="button" class="ghost danger sb-reset-scores">Reset both scores to 0</button>
    </div>
  </details></div>`

  let state=null, offset=0, last=null, lastScores=null
  const q=selector=>root.querySelector(selector)
  const run=op=>Promise.resolve(send(op)).catch(onError)
  const teamName=team=>state?.[team].name||(team==='home'?'Home':'Away')
  const buzz=()=>{try{navigator.vibrate?.(8)}catch{}}

  for(const team of teams){
    const box=q(`.sb-pad[data-team=${team}]`)
    for(const button of box.querySelectorAll('[data-delta]'))button.onclick=()=>{
      const delta=Number(button.dataset.delta)
      buzz();last={team,delta,at:Date.now()};showUndo()
      run({type:'score',team,delta})
    }
    box.querySelector('.sb-ball').onclick=()=>run({type:'possession',team:state?.possession===team?null:team})
    const setup=q(`.sb-setup-team[data-team=${team}]`), name=setup.querySelector('.sb-name-input')
    let timer
    name.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>run({type:'team',team,name:name.value}),400)}
    name.onchange=()=>{clearTimeout(timer);run({type:'team',team,name:name.value})}
    name.onkeydown=event=>{if(event.key==='Enter')name.blur()}
    setup.querySelector('.sb-color').onchange=event=>run({type:'team',team,color:event.target.value})
  }

  // Undo the last score change for a short while after it, so a mis-tap is one tap to fix.
  function showUndo(){
    const live=last&&Date.now()-last.at<undoWindow, undo=q('.sb-undo')
    undo.hidden=!live;q('.sb-hint').hidden=!!live
    if(live)undo.textContent=`Undo ${last.delta>0?'+':'−'}${Math.abs(last.delta)} ${teamName(last.team)}`
  }
  q('.sb-undo').onclick=()=>{if(!last)return;const {team,delta}=last;last=null;showUndo();buzz();run({type:'score',team,delta:-delta})}

  q('.sb-start').onclick=()=>{buzz();run({type:'clock',action:state?.clock.running?'stop':'start'})}
  q('.sb-reset-clock').onclick=()=>run({type:'clock',action:'reset'})
  for(const button of root.querySelectorAll('[data-adjust]'))button.onclick=()=>run({type:'clock',action:'adjust',ms:Number(button.dataset.adjust)})
  const stepPeriod=step=>{
    const index=periodChoices.indexOf(state?.period)
    const next=index<0?periodChoices[step>0?0:periodChoices.length-1]:periodChoices[Math.min(periodChoices.length-1,Math.max(0,index+step))]
    run({type:'period',value:next})
  }
  q('.sb-period-prev').onclick=()=>stepPeriod(-1)
  q('.sb-period-next').onclick=()=>stepPeriod(1)
  q('.sb-show-score').onclick=()=>run({type:'show',score:!state?.showScore})
  q('.sb-show-clock').onclick=()=>run({type:'show',clock:!state?.showClock})

  const setClock=()=>{
    const minutes=Number(q('.sb-minutes').value)
    if(!q('.sb-minutes').value||!Number.isFinite(minutes)||minutes<0||minutes>600){onError(new Error('Enter the clock length in minutes, up to 600.'));return}
    run({type:'clock',action:'set',ms:Math.round(minutes*60_000)})
  }
  q('.sb-set-clock').onclick=setClock
  q('.sb-minutes').onkeydown=event=>{if(event.key==='Enter'){setClock();event.target.blur()}}
  for(const button of root.querySelectorAll('[data-direction]'))button.onclick=()=>{
    if(state?.clock.direction===button.dataset.direction)return
    if(state?.clock.running&&!confirm('Switching direction stops and resets the clock. Continue?'))return
    run({type:'clock',action:'direction',direction:button.dataset.direction})
  }
  const period=q('.sb-period-input')
  let periodTimer
  period.oninput=()=>{clearTimeout(periodTimer);periodTimer=setTimeout(()=>run({type:'period',value:period.value}),400)}
  period.onkeydown=event=>{if(event.key==='Enter')period.blur()}
  q('.sb-reset-scores').onclick=()=>{if(confirm('Reset both scores to 0?')){last=null;showUndo();run({type:'reset-scores'})}}

  const editing=element=>document.activeElement===element
  function update(next,serverOffset=offset){
    state=next;offset=serverOffset
    if(!state)return
    for(const team of teams){
      const data=state[team], name=teamName(team)
      for(const el of root.querySelectorAll(`[data-team=${team}]`))el.style.setProperty('--team',data.color)
      const board=q(`.sb-team[data-team=${team}]`), score=board.querySelector('.sb-score')
      board.querySelector('.sb-name').textContent=name
      if(lastScores&&lastScores[team]!==data.score){score.classList.remove('bump');void score.offsetWidth;score.classList.add('bump')}
      score.value=data.score
      board.classList.toggle('has-ball',state.possession===team)
      const box=q(`.sb-pad[data-team=${team}]`)
      box.querySelector('.sb-pad-name').textContent=name
      box.querySelector('.sb-ball').setAttribute('aria-pressed',String(state.possession===team))
      box.querySelector('.sb-minus').disabled=data.score<=0
      const setup=q(`.sb-setup-team[data-team=${team}]`)
      const input=setup.querySelector('.sb-name-input');if(!editing(input))input.value=data.name
      const color=setup.querySelector('.sb-color');if(!editing(color))color.value=data.color
    }
    lastScores={home:state.home.score,away:state.away.score}
    q('.sb-period-value').textContent=state.period||'—'
    q('.sb-period-label').textContent=state.period
    const index=periodChoices.indexOf(state.period)
    q('.sb-period-prev').disabled=index===0
    q('.sb-period-next').disabled=index===periodChoices.length-1
    if(!editing(period))period.value=state.period
    const minutes=q('.sb-minutes');if(!editing(minutes))minutes.value=+(state.clock.preset/60_000).toFixed(2)
    const start=q('.sb-start'), running=state.clock.running, empty=!running&&state.clock.direction==='down'&&state.clock.base<=0
    start.textContent=running?'Stop clock':empty?'Clock at 0 · Reset to start':'Start clock'
    start.classList.toggle('running',running)
    start.disabled=empty
    for(const button of root.querySelectorAll('[data-direction]'))button.setAttribute('aria-checked',String(button.dataset.direction===state.clock.direction))
    q('.sb-show-score').setAttribute('aria-checked',String(state.showScore))
    q('.sb-show-clock').setAttribute('aria-checked',String(state.showClock))
    showUndo();tick()
  }
  function tick(){
    if(!state)return
    q('.sb-clock').textContent=formatClock(clockValue(state.clock,Date.now()+offset))
    q('.sb-clock').classList.toggle('running',state.clock.running)
    if(last&&Date.now()-last.at>=undoWindow)showUndo()
  }
  setInterval(tick,100)
  return {update}
}

// Keep a small clock offset to the Studio server so every screen shows the same time.
export function serverOffset(sentAt,receivedAt,serverNow){return serverNow-(sentAt+receivedAt)/2}
