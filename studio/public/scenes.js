export const shows={
  turkey:{name:'Turkey Bowl',sources:['wide','sideline','commentary','break'],mix:['commentary','wide','sideline'],split:['wide','commentary']},
  draft:{name:'Fantasy Draft',sources:['draft','interview','commentary','break'],mix:['commentary','draft','interview'],split:['draft','commentary']},
}
export const sources={
  wide:{name:'Wide Cam',audio:'Field ambience'},
  sideline:{name:'Sideline Cam',audio:'Sideline mic'},
  commentary:{name:'Commentary',audio:'Commentary'},
  break:{name:'Break'},
  draft:{name:'Draft Board',audio:'Draft audio'},
  interview:{name:'Interview Cam',audio:'Interview mic'},
}
export function takeProgram(program,preview){return [preview,program]}

export const defaultFormat='landscape'
export const outputFormats={
  landscape:{width:1280,height:720},
  portrait:{width:720,height:1280},
}

// Per-camera orientation: quarter-turn rotation, mirror, and fit (whole image) or fill (crop to frame).
export const defaultTransform={rotate:0,mirror:false,fill:false}
export function normalizeTransform(value){
  const rotate=[0,90,180,270].includes(value?.rotate)?value.rotate:0
  return {rotate,mirror:value?.mirror===true,fill:value?.fill===true}
}
export function placeVideo(videoWidth,videoHeight,width,height,{rotate=0,fill=false}={}){
  const turned=rotate%180!==0
  const frameWidth=turned?videoHeight:videoWidth, frameHeight=turned?videoWidth:videoHeight
  const scale=(fill?Math.max:Math.min)(width/frameWidth,height/frameHeight)
  return {width:videoWidth*scale,height:videoHeight*scale}
}
