// A read-only, same-origin output. Keep at most one frame in flight.
export function previewWindow(viewport,s,t) {
  const token=crypto.randomUUID()
  const channel=new BroadcastChannel('shadow-monitor-'+token)
  let pending=true,dirty=true,closed=false,request=0
  const readyTimer=setTimeout(()=>{s.emit('toast',{type:'err',text:t('未连接预览窗口')});stop()},12000)
  const canvas=document.getElementById('gl')
  // The independent window has its own document and keeps receiving theme
  // changes while playback is paused. This does not enqueue another frame.
  const sendTheme=()=>{if(!closed)channel.postMessage({theme:document.documentElement.dataset.theme||'classic'})}
  const themeObserver=new MutationObserver(sendTheme)
  themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
  const stop=()=>{
    if(closed)return
    closed=true;clearTimeout(readyTimer);clearTimeout(request)
    themeObserver.disconnect()
    channel.postMessage('stop')
    channel.close()
    viewport.monitorFrame=null
    window.removeEventListener('pagehide',stop)
  }
  async function render(){
    request=0
    if(closed||!dirty||pending||!canvas.width||!canvas.height)return
    dirty=false;pending=true
    const caption=(s.projectName||'')+'  /  '+(s.animName||'—')+'    '+s.time.toFixed(3)+' s'
    try{
      const frame=await createImageBitmap(canvas)
      try{if(!closed)channel.postMessage({frame,caption})}finally{frame.close()}
    }catch{stop();s.emit('toast',{type:'err',text:t('未连接预览窗口')})}
  }
  const update=()=>{if(!closed&&!request&&!pending&&dirty)request=setTimeout(render,33)}
  viewport.monitorFrame=()=>{dirty=true;update()}
  channel.onmessage=({data})=>{
    if(data==='ready')sendTheme()
    if(data==='ready'||data==='next'){clearTimeout(readyTimer);pending=false;update()}
    if(data==='closed')stop()
  }
  window.addEventListener('pagehide',stop)
  window.open('/src/ui/monitor.html#'+token,'_blank','popup,width=900,height=680,noopener')
  return stop
}
