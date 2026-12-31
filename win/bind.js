const idfile=path.join(process.env.LOCALAPPDATA,'SwitchDesk','target.txt')
const readTarget=()=>fs.existsSync(idfile)?fs.readFileSync(idfile,'utf8').trim():''
const normal=serial=>/^[A-Z0-9]{8,24}$/.test(serial)
let root=path.dirname(idfile)
function useTarget(serial){
 if(!normal(serial))throw Error('製造番号が不正です')
 root=path.join(path.dirname(idfile),serial)
 fs.mkdirSync(root,{recursive:true})
}
if(normal(readTarget()))useTarget(readTarget())
d.bindDevice=serial=>{
 if(!normal(serial))throw Error('製造番号を確認できません')
 if(readTarget()&&readTarget()!==serial)throw Error('初回登録したスイッチと製造番号が異なります')
 useTarget(serial)
 if(!readTarget())fs.writeFileSync(idfile,serial,{flag:'wx'})
}
