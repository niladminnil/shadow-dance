// Independent binary output for normalized Shadow Dance documents.
// Sibling JSON output owns format conversions. Never hide a lossy conversion.
import { serializeDoc } from './spine-write.js'
import { parseSkel4 } from './skel4.js'
import { SkelOutput, entries, requireSkel as check } from './skel-output.js'
import { setupContext, writeSetup } from './skel-setup-write.js'
import { writeAnimations } from './skel-animation-write.js'

function withoutStudio(doc) {
  const animations = entries(doc.animations).map(([name,a])=>[name,{...a,studioInputs:undefined}])
  return { ...doc, studio:undefined, animations:Object.fromEntries(animations) }
}

const target = options => options.version ?? '4.2.0'

// Check fields that the JSON converter may otherwise normalize or omit.
const animationFields = new Set(['bones','slots','ik','transform','path','paths','physics','slider',
  'attachments','deform','events','drawOrder','drawOrderFolder','color','duration','studioInputs','dst'])

function checkSource(doc) {
  check(!doc.constraints?.length, '请先将原始 Spine JSON 规范化为影舞文档')
  for (const bone of doc.bones) {
    for (const field of ['x','y','rotation','shearX','shearY','length']) {
      check(bone[field]==null || Number.isFinite(bone[field]),bone.name+' 的 '+field+' 无效')
    }
  }
  for (const [name,animation] of entries(doc.animations)) {
    for (const [kind,row] of entries(animation)) {
      check(row==null || animationFields.has(kind),name+' 含不支持的动画字段 '+kind)
    }
    for (const [,tracks] of entries(animation.paths || animation.path)) {
      if (!Array.isArray(tracks)) for (const [field] of entries(tracks)) {
        check(['position','spacing','mix'].includes(field),name+' 含未知路径轨道 '+field)
      }
    }
    for (const [,slots] of entries(animation.attachments)) for (const [,items] of entries(slots)) {
      for (const [,tracks] of entries(items)) for (const [type] of entries(tracks)) {
        check(type==='sequence',name+' 含未知或未经规范化的附件轨道 '+type)
      }
    }
  }
}

export function exportSkel(doc, options = {}) {
  const version=target(options)
  check(/^4\.[23](?:\.\d+)?$/.test(version), '仅支持 Spine 4.2 / 4.3 SKEL，收到 '+version)
  const source = options.omitStudio===true ? withoutStudio(doc) : doc
  checkSource(source)
  const data = serializeDoc(source,{version,strict:true})
  const ctx = setupContext(data)
  const w = new SkelOutput()
  writeSetup(w,ctx,source)
  writeAnimations(w,ctx)
  const bytes = w.finish(data.skeleton)
  // Fail before returning any bytes if counts, references or section boundaries disagree.
  parseSkel4(bytes)
  return bytes
}

export function skelExportReport(doc, options = {}) {
  const report = { adapter:'spine-skel', version:target(options), warnings:[], lossless:false }
  try {
    const bytes=exportSkel(doc,options)
    report.bytes=bytes.length
    report.lossless=true
  } catch(error) {
    report.warnings.push(error.message)
  }
  return report
}
