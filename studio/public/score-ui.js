// Score and clock controls, shared by the producer desk and the scorekeeper page.
import {teams,periodChoices,scoreSteps,clockValue,formatClock} from './scoreboard.js'

const teamMarkup=team=>`
  <div class="team" data-team="${team}">
    <div class="team-head">
      <input type="color" class="team-color" aria-label="${team} team color">
      <input class="team-name" maxlength="20" autocomplete="off" aria-label="${team} team name">
      <button type="button" class="sm possession" aria-pressed="false" title="Mark who has possession">Ball</button>
    </div>
    <output class="team-score" aria-live="polite">0</output>
    <div class="score-buttons">${scoreSteps.map(step=>`<button type="button" data-delta="${step}" class="${step<0?'minus':''}">${step<0?'−'+Math.abs(step):'+'+step}</button>`).join('')}</div>
  </div>`

export function mountScoreControls(root,{send,onError=()=>{}}){
  root.classList.add('score-controls')
  root.innerHTML=teamMarkup('home')+`
  <div class="game">
    <div class="game-clock" role="timer" aria-label="Game clock">12:00</div>
    <div class="row center"><button type="button" class="primary clock-toggle">Start clock</button><button type="button" class="clock-reset">Reset</button></div>
    <div class="row center adjust">${[-10,-1,1,10].map(s=>`<button type="button" class="sm" data-adjust="${s*1000}">${s<0?'−'+Math.abs(s):'+'+s}s</button>`).join('')}</div>
    <div class="row center"><input class="clock-minutes" type="number" min="0" max="600" step="0.5" inputmode="decimal" aria-label="Clock minutes"><span class="unit">min</span><button type="button" class="sm clock-set">Set clock</button><button type="button" class="sm clock-direction" aria-pressed="false">Count up</button></div>
    <div class="field"><label>Period</label><input class="period" maxlength="12" autocomplete="off"><div class="chips period-chips">${periodChoices.map(p=>`<button type="button" class="quick" data-period="${p}">${p}</button>`).join('')}</div></div>
    <div class="shows">
      <button type="button" role="switch" class="switch show-score" aria-checked="false"></button><span>Score on stream</span>
      <button type="button" role="switch" class="switch show-clock" aria-checked="false"></button><span>Clock on stream</span>
    </div>
    <button type="button" class="ghost sm reset-scores">Reset scores</button>
  </div>`+teamMarkup('away')

  let state=null, offset=0
  const q=selector=>root.querySelector(selector)
  const run=op=>Promise.resolve(send(op)).catch(onError)
  for(const team of teams){
    const box=q(`.team[data-team=${team}]`)
    for(const button of box.querySelectorAll('[data-delta]'))button.onclick=()=>run({type:'score',team,delta:Number(button.dataset.delta)})
    const name=box.querySelector('.team-name')
    let timer
    name.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>run({type:'team',team,name:name.value}),400)}
    name.onchange=()=>{clearTimeout(timer);run({type:'team',team,name:name.value})}
    box.querySelector('.team-color').onchange=event=>run({type:'team',team,color:event.target.value})
    box.querySelector('.possession').onclick=()=>run({type:'possession',team:state?.possession===team?null:team})
  }
  q('.clock-toggle').onclick=()=>run({type:'clock',action:state?.clock.running?'stop':'start'})
  q('.clock-reset').onclick=()=>run({type:'clock',action:'reset'})
  for(const button of root.querySelectorAll('[data-adjust]'))button.onclick=()=>run({type:'clock',action:'adjust',ms:Number(button.dataset.adjust)})
  const setClock=()=>{
    const minutes=Number(q('.clock-minutes').value)
    if(!Number.isFinite(minutes)||minutes<0||minutes>600){onError(new Error('Enter the clock time in minutes, up to 600.'));return}
    run({type:'clock',action:'set',ms:Math.round(minutes*60_000)})
  }
  q('.clock-set').onclick=setClock
  q('.clock-minutes').onkeydown=event=>{if(event.key==='Enter')setClock()}
  q('.clock-direction').onclick=()=>run({type:'clock',action:'direction',direction:state?.clock.direction==='up'?'down':'up'})
  const period=q('.period')
  let periodTimer
  period.oninput=()=>{clearTimeout(periodTimer);periodTimer=setTimeout(()=>run({type:'period',value:period.value}),400)}
  for(const chip of root.querySelectorAll('[data-period]'))chip.onclick=()=>{period.value=chip.dataset.period;run({type:'period',value:chip.dataset.period})}
  q('.show-score').onclick=()=>run({type:'show',score:!state?.showScore})
  q('.show-clock').onclick=()=>run({type:'show',clock:!state?.showClock})
  q('.reset-scores').onclick=()=>{if(confirm('Reset both scores to 0?'))run({type:'reset-scores'})}

  const editing=element=>document.activeElement===element
  function update(next,serverOffset=offset){
    state=next;offset=serverOffset
    if(!state)return
    for(const team of teams){
      const box=q(`.team[data-team=${team}]`), data=state[team]
      box.style.setProperty('--team',data.color)
      box.querySelector('.team-score').value=data.score
      const name=box.querySelector('.team-name');if(!editing(name))name.value=data.name
      const color=box.querySelector('.team-color');if(!editing(color))color.value=data.color
      box.querySelector('.possession').setAttribute('aria-pressed',String(state.possession===team))
    }
    if(!editing(period))period.value=state.period
    for(const chip of root.querySelectorAll('[data-period]'))chip.setAttribute('aria-pressed',String(chip.dataset.period===state.period))
    const minutes=q('.clock-minutes');if(!editing(minutes))minutes.value=+(state.clock.preset/60_000).toFixed(2)
    q('.clock-toggle').textContent=state.clock.running?'Stop clock':'Start clock'
    q('.clock-toggle').classList.toggle('running',state.clock.running)
    q('.clock-direction').setAttribute('aria-pressed',String(state.clock.direction==='up'))
    q('.show-score').setAttribute('aria-checked',String(state.showScore))
    q('.show-clock').setAttribute('aria-checked',String(state.showClock))
    tick()
  }
  function tick(){if(state)q('.game-clock').textContent=formatClock(clockValue(state.clock,Date.now()+offset))}
  setInterval(tick,100)
  return {update}
}

// Keep a small clock offset to the Studio server so every screen shows the same time.
export function serverOffset(sentAt,receivedAt,serverNow){return serverNow-(sentAt+receivedAt)/2}
