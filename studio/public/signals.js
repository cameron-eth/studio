// Shared by the producer desk and guest pages.

// The desk publishes what is on Program and Preview as its own LiveKit participant
// attributes, so camera operators can show a tally light without any data channel.
export function encodeTally({program=[],preview=[],recording=false,format='landscape'}){
  return {program:program.join(','),preview:preview.join(','),recording:recording?'1':'0',format:format==='portrait'?'portrait':'landscape'}
}
export function decodeTally(attributes){
  if(!attributes||typeof attributes.program!=='string')return null
  const list=value=>typeof value==='string'&&value?value.split(','):[]
  return {program:list(attributes.program),preview:list(attributes.preview),recording:attributes.recording==='1',format:attributes.format==='portrait'?'portrait':'landscape'}
}
export function tallyFor(id,state){
  if(!state)return 'off'
  return state.program.includes(id)?'program':state.preview.includes(id)?'preview':'off'
}

// Meter scale: -60 dBFS maps to 0 and 0 dBFS to 1.
export const meterFloor=-60
export const toMeter=db=>Math.min(1,Math.max(0,(db-meterFloor)/-meterFloor))
export function measure(samples){
  let sum=0,peak=0
  for(const sample of samples){sum+=sample*sample;const a=Math.abs(sample);if(a>peak)peak=a}
  const rms=Math.sqrt(sum/(samples.length||1))
  const db=value=>value>0?20*Math.log10(value):-Infinity
  return {level:toMeter(db(rms)),peak:toMeter(db(peak)),clip:peak>=.98}
}
