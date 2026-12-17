import {forkWorkspace} from './workspace.js'

// Deliberately limited to editor operations. No files, network, script evaluation,
// session management or history navigation inside speculative workspaces.
const permitted=new Set(['bone.create','bone.update','bone.delete','slot.create','slot.rename','slot.delete',
  'anim.create','anim.rename','anim.delete','keyframe.insert','mesh.limitInfluences','mesh.splitVertices',
  'mesh.lock','motion.direct','rig.contour','rig.layers','audio.mouth','motion.capture','motion.retarget','motion.simplify','motion.cycle'])

export const workflowTool={name:'workflow.run',write:true,editsSession:false,
  schema:{extension:'object?',params:'object?',commands:'object[]?',checks:'object[]?',alternatives:'array?',expectedHash:'string?'}}

export async function runWorkflow(active,args,verifyFrame) {
  const {commands,checks,alternatives=[]}=args
  if (!Array.isArray(checks) || !checks.length || checks.length>24 ||
      !Array.isArray(alternatives) || alternatives.length>4) throw Error('Expected 1–24 frames and up to 4 alternatives')
  const attempts=[commands,...alternatives], failures=[]
  for(const script of attempts) {
    if(!Array.isArray(script) || !script.length || script.length>256) throw Error('Expected 1–256 editor commands')
    for(const step of script) {
      if(!permitted.has(step?.name) || !Object.hasOwn(active.commands,step.name) || step.dryRun || step.txn)
        throw Error('Unsupported workflow step '+step?.name)
    }
  }
  for(const [index,script] of attempts.entries()) {
    const candidate=forkWorkspace(active)
    const s=candidate.state
    try {
      if (s.editDepth) throw Error('An edit is already in progress')
      s.beginEdit('自动化脚本')
      for (const step of script) {
        const result=await candidate.commands[step.name].run(step.args||{})
        if(result?.ok===false) throw Error(result.message||step.name)
      }
      s.endEdit()
      if (s.editDepth) throw Error('Unfinished edit')
      const validation=await candidate.commands['doc.validate'].run()
      if (!validation.ok) throw Error(JSON.stringify(validation.errors.slice(0,3)))
      // Sampling a verification frame must not move the artist's playhead.
      const frames=[]
      const preview=forkWorkspace(candidate)
      for(const check of checks) {
        const {anim,time=0,width=256,height=256,minPixels=1,pixelHash}=check
        if (!Object.hasOwn(s.doc.animations,anim) || !Number.isFinite(time) || time<0 ||
            ![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=2048) ||
            !Number.isInteger(minPixels) || minPixels<0 || minPixels>width*height)
          throw Error('Invalid verification frame')
        const frame=await verifyFrame(preview.state,{anim,time,width,height})
        if (frame.opaquePixels<minPixels || (pixelHash!=null && frame.pixelHash!==pixelHash))
          throw Error('Frame mismatch '+anim+' @ '+time+' · '+frame.opaquePixels+' px · '+frame.pixelHash)
        frames.push(frame)
      }
      return {candidate,report:{accepted:index,failures,frames,steps:script.length,warnings:validation.warnings}}
    } catch(e) {
      failures.push({index,reason:String(e.message).slice(0,512)})
    }
  }
  throw Error('No candidate committed · '+JSON.stringify(failures))
}
