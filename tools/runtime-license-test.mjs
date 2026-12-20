import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {gpl,licenseFiles} from '../src/core/runtime-license.js'
assert.equal(gpl,readFileSync(new URL('../LICENSE',import.meta.url),'utf8').replaceAll('\r\n','\n'))
assert.match(licenseFiles()[1].data,/GPL-3.0-only/)
for(const file of ['game-export','unity-rig','godot-rig'])assert.ok(readFileSync(new URL('../src/core/'+file+'.js',import.meta.url),'utf8').includes('...licenseFiles()'))
console.log('PASS runtime SPDX and full license fidelity')
