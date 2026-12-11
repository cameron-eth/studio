let sdkPromise
export function sdk(){
  sdkPromise??=new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.src='https://cdn.jsdelivr.net/npm/livekit-client@2.25.0/dist/livekit-client.umd.min.js'
    script.referrerPolicy='no-referrer'
    const fail=()=>{clearTimeout(timer);script.remove();reject(new Error('Could not load LiveKit. Check your internet connection.'))}
    const timer=setTimeout(fail,12000)
    script.onerror=fail
    script.onload=()=>{if(window.LivekitClient?.Room){clearTimeout(timer);resolve(window.LivekitClient)}else fail()}
    document.head.append(script)
  }).catch(err=>{sdkPromise=null;throw err})
  return sdkPromise
}
export async function joinCredentials(role,invite){
  const response=await fetch('/api/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({role,invite})})
  const data=await response.json()
  if(!response.ok)throw new Error(data.error)
  return data
}
