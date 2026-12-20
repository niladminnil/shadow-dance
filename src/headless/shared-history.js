import {createWorkspace} from './workspace.js'
import {snapshotDoc,diffDoc} from './commands.js'
import {runWorkflow} from './workflow.js'

// This object exists only while the project owner has the collaboration dialog open.
// No directory handles, network or script execution are exposed to a proposal.
export function createSharedHistory(s,verify) {
  const session=crypto.randomUUID()
  let doc=s.doc, revision=s.revision, closed=false, pending, busy=false
  const seen=new Set()
  function guard(){
    if(closed||s.doc!==doc||s.revision!==revision||s.editDepth)throw Error('STALE_SESSION')
  }
  function describe(){
    guard()
    return {format:'shadow-history/1',session,revision,project:s.projectName,animation:s.animName,time:s.time,
      animations:s.animNames(),bones:s.doc.bones.map(b=>b.name),
      undo:s.undoStack.map(x=>x.label),redo:s.redoStack.map(x=>x.label)}
  }
  async function preview(job){
    guard()
    if(busy||pending)throw Error('BUSY')
    if(job?.session!==session||job.revision!==revision||!/^([a-f0-9]{32})$/.test(job.id)||seen.has(job.id))
      throw Error('STALE_PROPOSAL')
    busy=true
    seen.add(job.id)
    try{
      if(['undo','redo'].includes(job.action)){
        const entry=s[job.action+'Stack'].at(-1)
        if(!entry)throw Error('EMPTY_HISTORY')
        pending={action:job.action,id:job.id,entry}
        return {action:job.action,label:entry.label}
      }
      if(job.action!=='edit'||!Array.isArray(job.commands)||!Array.isArray(job.checks))throw Error('INVALID_PROPOSAL')
      const {candidate,report}=await runWorkflow(createWorkspace(s),job,verify)
      guard()
      const diff=diffDoc(snapshotDoc(s),snapshotDoc(candidate.state))
      if(!Object.values(diff.counts).some(Boolean))throw Error('EMPTY_EDIT')
      pending={action:'edit',id:job.id,candidate:candidate.state}
      return {action:'edit',diff,report}
    }finally{busy=false}
  }
  function decide(allow){
    guard()
    if(!pending)throw Error('NO_PROPOSAL')
    const {id,action,candidate,entry}=pending
    if(allow){
      if(action==='edit'){
        s.commit('Python · '+id.slice(0,8),()=>{
          s.doc=candidate.doc
          s.animName=candidate.animName
          s.time=candidate.time
          s.sel={...candidate.sel,keys:[]}
          s.hiddenSlots=new Set(candidate.hiddenSlots)
          s.rebuild()
          s.skel.setSkinLayers(candidate.skel.skinLayers)
          s.applyPose()
        })
        s.emit('anim');s.emit('time');s.emit('sel')
      }else{
        if(s[action+'Stack'].at(-1)!==entry)throw Error('STALE_HISTORY')
        s[action]()
      }
      doc=s.doc
      revision=s.revision
    }
    pending=null
    return {id,ok:!!allow,action,revision}
  }
  return {describe,preview,decide,close(){closed=true;pending=null}}
}
