import {forkWorkspace} from './workspace.js'

// Deliberately limited to editor operations. No files, network, script evaluation,
// session management or history navigation inside speculative workspaces.
const permitted=new Set(['bone.create','bone.update','bone.delete','slot.create','slot.rename','slot.delete',
  'anim.create','anim.rename','anim.delete','keyframe.insert','mesh.limitInfluences','mesh.splitVertices',
  'mesh.lock','motion.direct','rig.contour','rig.layers','audio.mouth','motion.capture','motion.retarget','motion.simplify','motion.cycle'])

export const workflowTool={name:'workflow.run',write:true,editsSession:false,
  schema:{extension:'object?',params:'object?',commands:'object[]?',checks:'object[]?',alternatives:'array?',adjust:'object?',expectedHash:'string?'}}

// Bounded numerical search for the smallest displacement from the requested edit.
// Only modifies one explicit scalar, never the verification requirements.
function corrections(script,a) {
  if(a==null)return []
  const step=script?.[a.step],v=step?.args?.[a.field]
  const fields={'bone.update':['x','y','rotation','scaleX','scaleY'],'keyframe.insert':['value']}
  if(!Number.isInteger(a.step)||!Object.hasOwn(fields,step?.name)||!fields[step.name].includes(a.field)||
    ![v,a.min,a.max,a.increment].every(Number.isFinite)||a.increment<=0||a.min>a.max||
    a.min>v||a.max<v||Math.ceil((a.max-a.min)/a.increment)>16)throw Error('Invalid adjustment range')
  const options=[]
  for(let i=0;i<=16;i++){
    const value=a.min+i*a.increment
    if(value>a.max+1e-10)break
    if(value!==v)options.push(Math.min(a.max,value))
  }
  return [...new Set(options)].sort((x,y)=>Math.abs(x-v)-Math.abs(y-v)).map(value=>
    script.map((s,i)=>i===a.step?{...s,args:{...s.args,[a.field]:value}}:s))
}

export async function runWorkflow(active,args,verifyFrame) {
  const {commands,checks,alternatives=[]}=args
  if (!Array.isArray(checks) || !checks.length || checks.length>24 ||
      !Array.isArray(alternatives) || alternatives.length>4) throw Error('Expected 1–24 frames and up to 4 alternatives')
  const tuned=corrections(commands,args.adjust)
  const attempts=[commands,...tuned,...alternatives], failures=[]
  for(const script of attempts) {
    if(!Array.isArray(script) || !script.length || script.length>256) throw Error('Expected 1–256 editor commands')
    for(const step of script) {
      if(!permitted.has(step?.name) || !Object.hasOwn(active.commands,step.name) || step.dryRun || step.txn)
        throw Error('Unsupported workflow step '+step?.name)
    }
  }
  let baseline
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
        const {minChanged=0,maxChanged=width*height,tolerance=0,region}=check
        const compare=check.minChanged!=null || check.maxChanged!=null || region!=null
        if(compare){
          if (![minChanged,maxChanged,tolerance].every(Number.isInteger)||minChanged<0||maxChanged<minChanged||
            maxChanged>width*height||tolerance<0||tolerance>255||!Object.hasOwn(active.state.doc.animations,anim)||
            (region!=null&&(!Array.isArray(region)||region.length!==4||!region.every(Number.isInteger)||
            region[0]<0||region[1]<0||region[2]<=0||region[3]<=0||region[0]+region[2]>width||region[1]+region[3]>height)))
            throw Error('Invalid visual comparison')
          baseline ||= forkWorkspace(active).state
        }
        const frame=await verifyFrame(preview.state,{anim,time,width,height},compare?{baseline,region,tolerance}:null)
        if(compare&&(!Number.isInteger(frame.changedPixels)||frame.changedPixels<minChanged||frame.changedPixels>maxChanged))
          throw Error('Visual mismatch '+anim+' @ '+time+' · '+frame.changedPixels+' changed pixels')
        if (frame.opaquePixels<minPixels || (pixelHash!=null && frame.pixelHash!==pixelHash))
          throw Error('Frame mismatch '+anim+' @ '+time+' · '+frame.opaquePixels+' px · '+frame.pixelHash)
        frames.push(frame)
      }
      const adjustment=index>0&&index<=tuned.length?{step:args.adjust.step,field:args.adjust.field,
        value:script[args.adjust.step].args[args.adjust.field]}:undefined
      return {candidate,report:{accepted:index,adjustment,failures,frames,steps:script.length,warnings:validation.warnings}}
    } catch(e) {
      failures.push({index,reason:String(e.message).slice(0,512)})
    }
  }
  throw Error('No candidate committed · '+JSON.stringify(failures))
}
