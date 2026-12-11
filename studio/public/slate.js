// The Break slate: editable text, an optional countdown and a background, drawn onto any canvas.

export const backgrounds={
  midnight:{name:'Midnight',from:'#1b2742',to:'#070b14',accent:'#75aaff'},
  field:{name:'Field',from:'#1f6040',to:'#07150e',accent:'#7be0a8'},
  crimson:{name:'Crimson',from:'#76202f',to:'#13060a',accent:'#ff8a96'},
  violet:{name:'Violet',from:'#40287a',to:'#0c0818',accent:'#b9a0ff'},
  zinc:{name:'Zinc',from:'#2a2a30',to:'#09090b',accent:'#e4e4e7'},
}
export const quickTitles=['Be right back','Starting soon','Halftime','Technical difficulties','Thanks for watching']

export function defaultSlate(showName=''){
  return {title:'Be right back',subtitle:showName,background:'midnight',minutes:5,countdownEnd:null}
}
const text=(value,max,fallback)=>typeof value==='string'?value.slice(0,max):fallback
export function normalizeSlate(saved,showName=''){
  const base=defaultSlate(showName)
  if(!saved||typeof saved!=='object')return base
  return {
    title:text(saved.title,60,base.title),
    subtitle:text(saved.subtitle,100,base.subtitle),
    background:Object.hasOwn(backgrounds,saved.background)?saved.background:base.background,
    minutes:Number.isInteger(saved.minutes)&&saved.minutes>=1&&saved.minutes<=180?saved.minutes:base.minutes,
    countdownEnd:Number.isFinite(saved.countdownEnd)?saved.countdownEnd:null,
  }
}
export function formatCountdown(ms){
  const total=Math.max(0,Math.ceil(ms/1000))
  const h=Math.floor(total/3600),m=Math.floor(total/60)%60,s=total%60
  return (h?h+':'+String(m).padStart(2,'0'):String(m))+':'+String(s).padStart(2,'0')
}
export function wrapLines(measure,value,maxWidth,maxLines){
  const words=value.trim().split(/\s+/).filter(Boolean), lines=[]
  for(const word of words){
    const last=lines.length-1
    if(last>=0&&measure(lines[last]+' '+word)<=maxWidth)lines[last]+=' '+word
    else lines.push(word)
  }
  if(lines.length>maxLines)lines.splice(maxLines-1,lines.length,lines.slice(maxLines-1).join(' '))
  return lines
}

export function drawSlate(ctx,slate,image,x,y,w,h,now=Date.now()){
  const bg=backgrounds[slate.background]||backgrounds.midnight
  ctx.save()
  ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip()
  if(image?.complete&&image.naturalWidth){
    const scale=Math.max(w/image.naturalWidth,h/image.naturalHeight),iw=image.naturalWidth*scale,ih=image.naturalHeight*scale
    ctx.drawImage(image,x+(w-iw)/2,y+(h-ih)/2,iw,ih)
    const shade=ctx.createLinearGradient(x,y,x,y+h)
    shade.addColorStop(0,'#000a');shade.addColorStop(.5,'#0008');shade.addColorStop(1,'#000c')
    ctx.fillStyle=shade;ctx.fillRect(x,y,w,h)
  }else{
    const fill=ctx.createRadialGradient(x+w*.5,y+h*.25,0,x+w*.5,y+h*.5,Math.hypot(w,h)*.65)
    fill.addColorStop(0,bg.from);fill.addColorStop(1,bg.to)
    ctx.fillStyle=fill;ctx.fillRect(x,y,w,h)
  }
  const unit=Math.min(w,h*1.25)
  const countdown=Number.isFinite(slate.countdownEnd)
  const font=(weight,size)=>weight+' '+Math.round(size)+'px Geist,system-ui,-apple-system,"Segoe UI",sans-serif'
  let titleSize=unit*.085
  ctx.font=font(750,titleSize)
  let lines=wrapLines(t=>ctx.measureText(t).width,slate.title||' ',w*.84,2)
  while(titleSize>unit*.04&&lines.some(line=>ctx.measureText(line).width>w*.86)){titleSize*=.92;ctx.font=font(750,titleSize)}
  const lineHeight=titleSize*1.12, subSize=unit*.036, clockSize=unit*.075
  const blockHeight=lines.length*lineHeight+(slate.subtitle?subSize*2.1:0)+(countdown?clockSize*1.6:0)+unit*.04
  let cy=y+(h-blockHeight)/2+lineHeight/2
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#f4f7fc'
  ctx.shadowColor='#0008';ctx.shadowBlur=unit*.02
  for(const line of lines){ctx.fillText(line,x+w/2,cy,w*.9);cy+=lineHeight}
  ctx.shadowBlur=0
  cy+=unit*.01
  ctx.fillStyle=bg.accent;ctx.fillRect(x+w/2-unit*.04,cy-unit*.004,unit*.08,Math.max(2,unit*.008))
  cy+=unit*.03
  if(slate.subtitle){
    ctx.font=font(500,subSize);ctx.fillStyle='#c4cedd'
    ctx.fillText(slate.subtitle,x+w/2,cy+subSize*.8,w*.88);cy+=subSize*2.1
  }
  if(countdown){
    ctx.font=font(700,clockSize);ctx.fillStyle=bg.accent
    ctx.fillText(formatCountdown(slate.countdownEnd-now),x+w/2,cy+clockSize*.7,w*.8)
  }
  ctx.restore()
}
