// Producer-built layouts (picture in picture, side by side) and on-screen graphics (name tags, on-mic tags).

export const corners=['tl','tr','bl','br']
export const insetSizes={s:.24,m:.32,l:.42}
export const layoutTypes=['pip','split']

export function normalizeLayout(raw,sourceIds){
  if(!raw||typeof raw!=='object')return null
  const id=typeof raw.id==='string'&&/^[a-z0-9]{4,16}$/.test(raw.id)?raw.id:null
  if(!id||!sourceIds.includes(raw.a)||!sourceIds.includes(raw.b)||raw.a===raw.b)return null
  return {
    id,
    type:layoutTypes.includes(raw.type)?raw.type:'pip',
    a:raw.a,b:raw.b,
    corner:corners.includes(raw.corner)?raw.corner:'br',
    size:Object.hasOwn(insetSizes,raw.size)?raw.size:'m',
    fill:raw.fill!==false,
  }
}
export function normalizeLayouts(list,sourceIds){
  if(!Array.isArray(list))return null
  const seen=new Set(),out=[]
  for(const raw of list){const layout=normalizeLayout(raw,sourceIds);if(layout&&!seen.has(layout.id)){seen.add(layout.id);out.push(layout)}}
  return out.slice(0,12)
}
export function newLayoutId(random=Math.random){return Array.from({length:8},()=>'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(random()*36)]).join('')}

// The inset box keeps the inset source's shape, sits in a corner with a margin, and never covers more than about half the frame.
export function pipBox(width,height,aspect,corner='br',size='m'){
  const margin=Math.round(Math.min(width,height)*.035)
  let w=width*(insetSizes[size]??insetSizes.m),h=w/aspect
  const maxH=height*.48
  if(h>maxH){h=maxH;w=h*aspect}
  const x=corner.endsWith('l')?margin:width-margin-w
  const y=corner.startsWith('t')?margin:height-margin-h
  return {x,y,w,h}
}
// Side by side in a wide frame, stacked top and bottom in a tall one.
export function splitRegions(width,height,gap=Math.max(2,Math.round(Math.min(width,height)*.006))){
  if(width>=height){const w=(width-gap)/2;return [{x:0,y:0,w,h:height},{x:w+gap,y:0,w,h:height}]}
  const h=(height-gap)/2
  return [{x:0,y:0,w:width,h},{x:0,y:h+gap,w:width,h}]
}

export function normalizeGraphics(raw,sourceIds){
  const tags={},onMic=[]
  for(const id of sourceIds){
    const tag=raw?.tags?.[id]
    tags[id]={text:typeof tag?.text==='string'?tag.text.slice(0,60):'',on:tag?.on===true}
  }
  const wanted=Array.isArray(raw?.onMic)?raw.onMic:['commentary']
  for(const id of wanted)if(sourceIds.includes(id)&&!onMic.includes(id))onMic.push(id)
  return {tags,onMic}
}
// Who gets an "On mic" tag: opted in, in this event's mix, unmuted, sending audio, and not visible in the shot.
export function onMicSources({optedIn,mixIds,mix,audible,visible,master=100}){
  if(master<=0)return []
  return optedIn.filter(id=>mixIds.includes(id)&&mix[id]&&!mix[id].muted&&mix[id].volume>0&&audible.has(id)&&!visible.includes(id))
}

const font=(weight,size)=>weight+' '+Math.round(size)+'px Geist,system-ui,-apple-system,"Segoe UI",sans-serif'
function roundedRect(ctx,x,y,w,h,r){ctx.beginPath();if(ctx.roundRect)ctx.roundRect(x,y,w,h,r);else ctx.rect(x,y,w,h)}

// Lower-third name tag in the bottom-left of a region.
export function drawNameTag(ctx,text,x,y,w,h){
  if(!text)return
  const unit=Math.min(w,h*1.6), size=Math.max(9,unit*.036), pad=size*.7, margin=Math.min(w,h)*.05
  ctx.save()
  ctx.font=font(600,size)
  const textWidth=Math.min(ctx.measureText(text).width,w*.8-pad*2-size*.35)
  const boxW=textWidth+pad*2+size*.35, boxH=size*2.1, bx=x+margin, by=y+h-margin-boxH
  ctx.shadowColor='#0007';ctx.shadowBlur=size*.6
  roundedRect(ctx,bx,by,boxW,boxH,size*.3);ctx.fillStyle='#09090be0';ctx.fill()
  ctx.shadowBlur=0
  ctx.fillStyle='#fafafa';ctx.fillRect(bx,by+boxH*.22,size*.18,boxH*.56)
  ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillStyle='#fafafa'
  ctx.fillText(text,bx+pad+size*.35,by+boxH/2+size*.03,textWidth)
  ctx.restore()
}
// "On mic" tags stacked in the top-right of the frame.
// On-mic tags stack in the top-right corner, moving down past anything in `avoid` (rects) they would cover.
export function drawOnMic(ctx,names,width,height,avoid=[]){
  if(!names.length)return
  const unit=Math.min(width,height*1.6), size=Math.max(9,unit*.026), pad=size*.75, margin=Math.min(width,height)*.04
  ctx.save()
  ctx.font=font(600,size)
  let y=margin
  for(const name of names){
    const label='On mic · '+name
    const textWidth=Math.min(ctx.measureText(label).width,width*.5)
    const icon=size*1.1, boxW=pad*2+icon+size*.5+textWidth, boxH=size*2, x=width-margin-boxW
    for(let moved=true;moved;){
      moved=false
      for(const r of avoid)if(r&&x<r.x+r.w&&x+boxW>r.x&&y<r.y+r.h&&y+boxH>r.y){y=r.y+r.h+size*.6;moved=true}
    }
    ctx.shadowColor='#0007';ctx.shadowBlur=size*.6
    roundedRect(ctx,x,y,boxW,boxH,boxH/2);ctx.fillStyle='#09090be0';ctx.fill()
    ctx.shadowBlur=0
    // Microphone glyph
    const cx=x+pad+icon/2, cy=y+boxH/2, s=icon/2
    ctx.strokeStyle='#4ade80';ctx.fillStyle='#4ade80';ctx.lineWidth=Math.max(1.2,size*.1);ctx.lineCap='round'
    roundedRect(ctx,cx-s*.35,cy-s*.95,s*.7,s*1.25,s*.35);ctx.fill()
    ctx.beginPath();ctx.arc(cx,cy-s*.15,s*.65,0,Math.PI);ctx.stroke()
    ctx.beginPath();ctx.moveTo(cx,cy+s*.5);ctx.lineTo(cx,cy+s*.9);ctx.stroke()
    ctx.fillStyle='#fafafa';ctx.textAlign='left';ctx.textBaseline='middle'
    ctx.fillText(label,x+pad+icon+size*.5,cy+size*.03,textWidth)
    y+=boxH+size*.5
  }
  ctx.restore()
}
