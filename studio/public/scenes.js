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
