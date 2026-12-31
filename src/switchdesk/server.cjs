async function resources(){
 const read=async c=>{try{return await d.cmd(c)}catch(e){if(e.message.includes('拒否'))return '';throw e}}
 const cpu=(await read('show processes cpu | include CPU utilization')).match(/five seconds:\s*(\d+)%\/(\d+)%;\s*one minute:\s*(\d+)%;\s*five minutes:\s*(\d+)%/)
 const mem=await read('show processes memory | include Pool Total')
 const pools=[...mem.matchAll(/^\s*(.*?) Pool Total:\s*(\d+)\s+Used:\s*(\d+)\s+Free:\s*(\d+)/gm)].map(m=>({name:m[1].trim(),total:+m[2],used:+m[3],free:+m[4]}))
 const f=(await read('show file systems | include flash:')).match(/^\s*\*?\s*(\d+)\s+(\d+)\s+flash\s+\w+\s+flash:/m)
 const cam=await read('show platform tcam utilization')
 return {cpu:cpu?cpu.slice(1).map(Number):null,pools,flash:f?{total:+f[1],free:+f[2],used:+f[1]-f[2]}:null,cam,time:Date.now()}
}

const http=require('http'),fs=require('fs'),crypto=require('crypto'),path=require('path'),d=require('./device.cjs')
process.chdir(__dirname)
const l3=require('./l3.cjs')
const feat=require('./features.cjs')
const ex=require('./extras.cjs')
let root=path.join(process.env.LOCALAPPDATA||'.','SwitchDesk','default')
fs.mkdirSync(root,{recursive:true})
const store=feat.createStore(()=>path.dirname(root))
try{
 const saved=store.getSettings()
 if(saved.transport?.mode==='ssh')d.setTransport(saved.transport).catch(()=>{})
 else if(saved.comPort)d.setPort(saved.comPort).catch(()=>{})
}catch{}
const token=crypto.randomUUID(),host='127.0.0.1:38750'
let state,err='',busy='',last=0,history=[],notice='',plan,lastAlerted=new Set(),alerts=[]
const check=(x,s='指定値が正しくありません')=>{if(!x)throw Error(s)}
const safeName=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(s)
const valid=v=>Number.isInteger(v)&&v>=2&&v<=1001
const file=id=>{check(/^\d{13}$/.test(id));return path.join(root,id+'.json')}
function list(){return fs.readdirSync(root).filter(n=>/^\d{13}\.json$/.test(n)).sort().reverse().map(n=>n.slice(0,-5))}
function pruneBackups(){
 const keep=Number(store.getSettings().backupKeep||0)
 if(!keep||keep<3)return
 const ids=list()
 for(const id of ids.slice(keep)){
  try{
   const b=JSON.parse(fs.readFileSync(file(id),'utf8'))
   if(b.reason==='auto')fs.unlinkSync(file(id))
  }catch{}
 }
}
function save(x,reason){
 const id=String(Date.now())
 fs.writeFileSync(file(id),JSON.stringify({...x,reason}),{flag:'wx'})
 pruneBackups()
 return id
}
function pushAlert(title,body,level='warn'){
 alerts.push({id:Date.now()+Math.random(),title,body,level,time:Date.now()})
 alerts=alerts.slice(-20)
}
function update(x){
 const {config,...y}=x
 if(state&&y.time-state.time<45000){
  let rates=y.ports.map((p,i)=>['rx','tx'].map(k=>Math.max(0,p[k]-state.ports[i][k])*8000/(y.time-state.time)))
  history.push({time:y.time,rates});history=history.slice(-60)
  for(let i=0;i<24;i++){
   if(state.ports[i].status==='connected'&&y.ports[i].status!=='connected'){
    pushAlert('ポート切断検知',`Gi1/0/${i+1} がリンクダウンしました（${y.ports[i].status}）`,'warn')
   }
  }
  const rxTotal=rates.reduce((n,r)=>n+r[0],0),txTotal=rates.reduce((n,r)=>n+r[1],0)
  try{store.appendMetric({time:y.time,rxTotal:Math.round(rxTotal),txTotal:Math.round(txTotal)})}catch{}
 }else history=[]
 state=y;err=''
}
function build(a,x){
 if(['l3svi','l3route','l3routing'].includes(a.kind))return l3.build(a,x)
 if(feat.KINDS.includes(a.kind))return feat.build(a,x)
 if(ex.KINDS.includes(a.kind))return ex.build(a,x)
 let lines=[],added=[],removed=[],changes=[],target=x.vtp
 const port=(id)=>{check(Number.isInteger(id)&&id>=1&&id<=24);return x.ports[id-1]}
 const setVlan=(v)=>{
  check(valid(v.id)&&safeName(v.name))
  added.push('vlan '+v.id,'name '+v.name,'exit')
 }
 const assign=(p,v,mode)=>{
  check(Number.isInteger(v)&&v>=1&&v<=1001&&['access','default'].includes(mode))
  check(['access','default'].includes(p.mode)&&/^\d+$/.test(p.vlan),'トランクなどの特殊ポートは変更できません')
  changes.push('interface Gi1/0/'+p.id,mode==='access'?'switchport mode access':'no switchport mode',v===1?'no switchport access vlan':'switchport access vlan '+v,'exit')
 }
 const toggle=(p,off)=>{check(typeof off==='boolean');changes.push('interface Gi1/0/'+p.id,off?'shutdown':'no shutdown','exit')}
 switch(a.kind){
  case 'toggle':toggle(port(a.id),a.off);break
  case 'assign':check(x.vlans.some(v=>v.id===a.vlan),'VLANがありません');assign(port(a.id),a.vlan,'access');break
  case 'vlan':setVlan(a);break
  case 'remove':check(valid(a.id)&&x.vlans.some(v=>v.id===a.id)&&!x.ports.some(p=>p.access===a.id||+p.vlan===a.id),'使用中のVLANは削除できません');removed.push('no vlan '+a.id);break
  case 'vtp':target=a.mode;break
  case 'persist':return ['write memory']
  case 'restore':{
   const b=JSON.parse(fs.readFileSync(file(a.id)))
   target=b.vtp
   check(b.ports.length===24&&b.vlans.some(v=>v.id===1))
   for(const v of b.vlans)if(v.id!==1&&!x.vlans.some(w=>w.id===v.id&&w.name===v.name))setVlan(v)
   for(const p of b.ports){
    const now=port(p.id)
    if(now.access!==p.access||now.mode!==p.mode){check(b.vlans.some(v=>v.id===p.access));assign(now,p.access,p.mode)}
    if(now.off!==p.off)toggle(now,p.off)
   }
   for(const v of x.vlans)if(valid(v.id)&&!b.vlans.some(w=>w.id===v.id))removed.push('no vlan '+v.id)
   break}
  default:throw Error('操作を選んでください')
 }
 if(target!==x.vtp){check(['Server','Transparent'].includes(target));lines.push('vtp mode '+target.toLowerCase())}
 if(added.length||removed.length){
  check(['Transparent','Server'].includes(target),'VTPモードを確認してください')
  for(const line of removed){
   const id=+line.split(' ').pop()
   check(!x.config.includes('interface Vlan'+id+'\n')&&!x.config.includes('voice vlan '+id+'\n'),'管理用または音声用VLANです')
  }
 }
 lines.push(...added,...changes,...removed)
 check(lines.length,'変更点はありません')
 return ['configure terminal',...lines,'end']
}
async function job(a){
 // Local-only operations
 if(a.kind==='ports')return {ports:await d.listPorts(),current:d.getPort(),transport:d.getTransport(),settings:store.getSettings()}
 if(a.kind==='setcom'){
  const next=await d.setPort(a.port)
  store.saveSettings({comPort:next,transport:d.getTransport()})
  notice='接続先ポートを '+next+' に切り替えました'
  return {current:next,transport:d.getTransport()}
 }
 if(a.kind==='setTransport'){
  const tr=await d.setTransport(a)
  store.saveSettings({transport:tr,comPort:tr.comPort})
  notice='接続方式を '+(tr.mode==='ssh'?'SSH ('+tr.sshHost+')':tr.comPort)+' に切り替えました'
  return {transport:tr,current:d.getPort()}
 }
 if(a.kind==='profiles'){
  const settings=store.getSettings()
  let profiles=Array.isArray(settings.profiles)?settings.profiles:[]
  if(!profiles.length){
   profiles=[{id:'default',name:'メイン 3750G',mode:d.getTransport().mode||'serial',comPort:d.getTransport().comPort||'COM4',sshHost:d.getTransport().sshHost||'',sshUser:d.getTransport().sshUser||'admin',note:'既定プロファイル'}]
  }
  let activeId=settings.activeProfileId||profiles[0].id
  if(a.save){
   const name=String(a.name||'').trim().slice(0,40)
   check(name.length>0,'スイッチ名を入力してください')
   const mode=a.mode==='ssh'?'ssh':'serial'
   const id=a.id&&/^[a-z0-9_-]{1,32}$/i.test(a.id)?a.id:('sw_'+Date.now())
   const entry={id,name,mode,comPort:String(a.comPort||'COM4').trim().toUpperCase(),sshHost:String(a.sshHost||'').trim(),sshUser:String(a.sshUser||'admin').trim(),note:String(a.note||'').trim().slice(0,60)}
   profiles=[...profiles.filter(p=>p.id!==id),entry]
   store.saveSettings({profiles,activeProfileId:activeId})
   return {profiles,activeId}
  }
  if(a.removeId){
   check(profiles.length>1,'最後の1台のプロファイルは削除できません')
   profiles=profiles.filter(p=>p.id!==a.removeId)
   if(activeId===a.removeId)activeId=profiles[0].id
   store.saveSettings({profiles,activeProfileId:activeId})
   return {profiles,activeId}
  }
  if(a.selectId){
   const target=profiles.find(p=>p.id===a.selectId)
   check(target,'指定されたプロファイルが見つかりません')
   const tr=await d.setTransport({mode:target.mode,comPort:target.comPort,sshHost:target.sshHost,sshUser:target.sshUser})
   state=null;history=[];err=''
   activeId=target.id
   store.saveSettings({profiles,activeProfileId:activeId,transport:tr,comPort:tr.comPort})
   notice='スイッチを「'+target.name+'」へ切り替えました'
   return {profiles,activeId,transport:tr,current:d.getPort()}
  }
  return {profiles,activeId}
 }
 if(a.kind==='subnet')return ex.calcSubnet(a.cidr)
 if(a.kind==='devices'){
  if(a.mac)return {devices:store.saveDevice(a.mac,a.label,a.trusted)}
  return {devices:store.getDevices()}
 }
 if(a.kind==='wol')return await ex.sendWol(a.mac,a.broadcast||'255.255.255.255')
 if(a.kind==='metrics')return {metrics:store.getMetrics()}
 if(a.kind==='schedules'){
  const cur=store.getSettings().schedules||[]
  if(a.add){
   check(Number.isInteger(a.port)&&a.port>=1&&a.port<=24,'ポート番号が不正です')
   check(/^\d{2}:\d{2}$/.test(a.startOff)&&/^\d{2}:\d{2}$/.test(a.endOff),'時刻は HH:MM 形式で指定してください')
   const next=[...cur.filter(s=>s.port!==a.port),{port:a.port,startOff:a.startOff,endOff:a.endOff,label:String(a.label||'').slice(0,30),enabled:true}]
   store.saveSettings({schedules:next})
   return {schedules:next}
  }
  if(a.removePort){
   const next=cur.filter(s=>s.port!==a.removePort)
   store.saveSettings({schedules:next})
   return {schedules:next}
  }
  return {schedules:cur}
 }
 if(a.kind==='backupSettings'){
  const keep=Number(a.keep||0)
  check(keep===0||(Number.isInteger(keep)&&keep>=3&&keep<=500),'保持数は 0（無制限）または 3〜500 を指定してください')
  store.saveSettings({backupKeep:keep})
  pruneBackups()
  return {backupKeep:keep,files:list()}
 }
 if(a.kind==='exportAllBackups'){
  const bundle=list().map(id=>({id,...JSON.parse(fs.readFileSync(file(id),'utf8'))}))
  return {text:JSON.stringify(bundle,null,2),filename:'switchdesk-backups-'+Date.now()+'.json'}
 }
 if(a.kind==='diff'){
  const readCfg=async id=>{
   if(id==='current'){await d.connect();return (await d.read(true)).config}
   return JSON.parse(fs.readFileSync(file(id))).config
  }
  const left=await readCfg(a.left),right=await readCfg(a.right)
  return feat.diffLines(left,right)
 }

 if(busy)throw Error('更新中です。少し待ってください')
 busy=a.kind;notice=''
 try{
  await d.connect()
  if(a.kind==='cli'){
   const rawCmd=String(a.command||'').trim()
   check(rawCmd.length>0&&rawCmd.length<=200&&!/[\r\n]/.test(rawCmd),'コマンドが不正です')
   check(!/^(reload|erase|delete|format|write erase)/i.test(rawCmd),'危険な初期化・再起動コマンドは内蔵CLIから直接実行できません')
   const out=await d.cmd(rawCmd)
   try{fs.appendFileSync(path.join(path.dirname(root),'cli.log'),`[${new Date().toISOString()}] > ${rawCmd}\n${out}\n\n`)}catch{}
   return {output:out}
  }
  if(a.kind==='syslog'){
   const clockStr=await d.cmd('show clock')
   const logRaw=await d.cmd('show logging')
   return {clock:clockStr.trim(),entries:ex.parseSyslog(logRaw)}
  }
  if(a.kind==='topology'){
   const st=state||await d.read(false)
   let cdp=''
   try{cdp=await d.cmd('show cdp neighbors detail')}catch{}
   const mac=await d.cmd('show mac address-table dynamic')
   const devices=store.getDevices()
   const learned=[...mac.matchAll(/^\s*(\d+)\s+([\da-f.]+)\s+DYNAMIC\s+([\w/.-]+)/gim)].map(m=>({vlan:+m[1],mac:m[2].toLowerCase(),port:m[3]}))
   return ex.parseTopology(st,cdp,learned,devices)
  }
  if(a.kind==='report'){
   const st=state||await d.read(false)
   const info=await d.cmd('show version | include IOS Software')
   const env=await d.cmd('show env all')
   const logRaw=await d.cmd('show logging')
   const payload={generatedAt:new Date().toISOString(),ports:st.ports,vlans:st.vlans,info,env,syslog:ex.parseSyslog(logRaw).slice(0,50)}
   if(a.format==='json')return {text:JSON.stringify(payload,null,2),filename:'switchdesk-report-'+Date.now()+'.json'}
   return {text:ex.buildHtmlReport(payload),filename:'switchdesk-report-'+Date.now()+'.html'}
  }
  if(a.kind==='health'){
   const usage=await resources()
   const info=await d.cmd('show version | include IOS Software')
   const env=await d.cmd('show env all')
   const mac=await d.cmd('show mac address-table dynamic')
   const errors=await d.cmd('show interfaces counters errors')
   const devices=store.getDevices()
   const learned=[...mac.matchAll(/^\s*(\d+)\s+([\da-f.]+)\s+DYNAMIC\s+([\w/.-]+)/gim)].map(m=>{
    const addr=m[2].toLowerCase(),reg=devices[addr]
    return {vlan:+m[1],mac:addr,port:m[3],label:reg?.label||'',trusted:!!reg?.trusted}
   })
   const unknown=learned.filter(x=>!x.trusted)
   for(const u of unknown){
    if(!lastAlerted.has(u.mac)){lastAlerted.add(u.mac);pushAlert('未登録端末を検知',`MAC ${u.mac}（VLAN ${u.vlan} / ${u.port}）`,'warn')}
   }
   const tempOk=env.includes('TEMPERATURE is OK')
   if(!tempOk)pushAlert('温度異常を検知','3750G の温度ステータスを確認してください','warn')
   const proc=usage.pools.find(p=>p.name==='Processor')
   try{
    store.appendMetric({
     time:Date.now(),
     cpu:usage.cpu?usage.cpu[0]:null,
     memPct:proc?Math.round(proc.used*1000/proc.total)/10:null,
     flashPct:usage.flash?Math.round(usage.flash.used*1000/usage.flash.total)/10:null,
     tempOk
    })
   }catch{}
   return {info,env,mac,errors,usage,learned,devices,metrics:store.getMetrics()}
  }
  if(a.kind==='usage')return await resources()
  let x=await d.read(true)
  update(x)
  if(a.kind==='advInspect'){
   const adv=feat.parseAdvanced(x.config)
   const extras=ex.parseExtras(x.config)
   let bindings=''
   try{bindings=await d.cmd('show ip dhcp binding')}catch{}
   return {...adv,extras,bindings,vlans:x.vlans,ports:x.ports,schedules:store.getSettings().schedules||[]}
  }
  if(a.kind==='inspect'||a.kind==='probe'){
   const l=l3.parse(x)
   l.brief=await d.cmd('show ip interface brief | include Vlan')
   l.table=await d.cmd('show ip route')
   if(a.kind==='probe'){
    const i=l.interfaces.find(i=>i.id===a.id)
    check(i&&l3.host(i.ip)&&l.brief.split('\n').some(s=>s.trim().split(/\s+/)[0]==='Vlan'+i.id&&/up\s+up\s*$/.test(s)),'送信元VLANはIP設定済みで up/up の必要があります')
    check(['192.168.0.1','1.1.1.1','8.8.8.8'].includes(a.target))
    l.result=await d.cmd('ping '+a.target+' source '+i.ip+' repeat 3 timeout 1')
   }
   return l
  }
  if(a.kind==='backup'){save(x,'manual');notice='設定をPCに保存しました';return}
  if(a.kind!=='execute'){
   const lines=build(a,x)
   plan={a,lines,id:crypto.randomUUID(),expires:Date.now()+120000,config:x.config,vlans:JSON.stringify(x.vlans),vtp:x.vtp}
   return {id:plan.id,lines}
  }
  const p=plan;plan=null
  check(p&&p.id===a.id&&p.expires>Date.now()&&x.config===p.config&&p.vlans===JSON.stringify(x.vlans)&&p.vtp===x.vtp,'設定または有効期限が変わりました。再確認してください')
  save(x,'auto')
  await d.apply(p.lines)
  x=await d.read(true);update(x)
  if(p.a.kind.startsWith('l3'))l3.verify(p.a,x)
  if(p.a.kind==='toggle')check(x.ports[p.a.id-1].off===p.a.off,'状態を確認してください')
  if(p.a.kind==='assign')check(x.ports[p.a.id-1].access===p.a.vlan&&x.ports[p.a.id-1].mode==='access','割り当てを確認してください')
  if(p.a.kind==='vlan')check(x.vlans.some(v=>v.id===p.a.id&&v.name===p.a.name),'VLANを確認してください')
  if(p.a.kind==='remove')check(!x.vlans.some(v=>v.id===p.a.id),'削除を確認してください')
  if(p.a.kind==='vtp')check(x.vtp===p.a.mode,'モードを確認してください')
  if(p.a.kind==='restore'){
   try{build(p.a,x);throw Error('復元後に差分があります')}catch(e){if(e.message!=='変更点はありません')throw e}
  }
  notice=p.a.kind==='persist'?'起動設定を保存しました':'反映しました。再起動後も使用する場合は起動設定を保存してください'
 }catch(e){d.reset();throw Error(e.message+(a.kind==='execute'?'。一部反映された可能性があります。自動バックアップと照合してください。':''))}
 finally{busy='';last=Date.now()}
}
async function checkSchedules(){
 if(busy||!state)return
 const listSch=store.getSettings().schedules||[]
 if(!listSch.length)return
 const now=new Date()
 for(const s of listSch){
  if(!s.enabled)continue
  const shouldOff=ex.isQuietTime(now,s.startOff,s.endOff)
  const isOff=state.ports[s.port-1]?.status==='disabled'
  if(shouldOff!==isOff){
   busy='schedule'
   try{
    await d.connect()
    await d.apply(['configure terminal','interface Gi1/0/'+s.port,shouldOff?'shutdown':'no shutdown','exit','end'])
    pushAlert('スケジュール実行',`Gi1/0/${s.port} を${shouldOff?'無効化':'有効化'}しました（${s.label||s.startOff+'-'+s.endOff}）`,'info')
   }catch{}finally{busy='';last=Date.now()}
  }
 }
}
async function poll(){
 if(busy||Date.now()-last<3500)return
 busy='poll'
 try{await d.connect();update(await d.read())}catch(e){err=e.message;d.reset()}
 finally{busy='';last=Date.now()}
 checkSchedules().catch(()=>{})
}
if(require.main===module){
const server=http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'nonce-"+token+"'; frame-ancestors 'none'; base-uri 'none'")
 function send(x){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x))}
 try{
  check(req.headers.host===host)
  if(req.url==='/network.js'){res.setHeader('Content-Type','application/javascript; charset=utf-8');return res.end(fs.readFileSync('network.js'))}
  if(req.url==='/advanced.js'){res.setHeader('Content-Type','application/javascript; charset=utf-8');return res.end(fs.readFileSync('advanced.js'))}
  if(req.url==='/extras.js'){res.setHeader('Content-Type','application/javascript; charset=utf-8');return res.end(fs.readFileSync('extras.js'))}
  if(req.url==='/ui.js'){res.setHeader('Content-Type','application/javascript; charset=utf-8');return res.end(fs.readFileSync('ui.js'))}
  if(req.url==='/'&&req.method==='GET'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(fs.readFileSync('index.html','utf8').replaceAll('TOKEN_HERE',token))}
  check(req.headers['x-key']===token)
  if(req.url==='/state'){poll();const outAlerts=alerts.splice(0);return send({state,history,busy,err,notice,files:list(),comPort:d.getPort(),alerts:outAlerts})}
  check(req.method==='POST'&&req.headers.origin==='http://'+host)
  let s='';for await(const b of req){s+=b;check(s.length<4096)}
  const a=JSON.parse(s)
  if(a.kind==='export')return send({text:JSON.parse(fs.readFileSync(file(a.id))).config})
  if(a.kind==='exit'){check(!busy||busy==='poll');send({});server.close();while(busy)await new Promise(r=>setTimeout(r,200));try{await d.cmd('terminal length 24');await d.cmd('disable')}finally{process.exit()}}
  while(busy==='poll')await new Promise(r=>setTimeout(r,150))
  send(await job(a)||{})
 }catch(e){if(!res.writableEnded)send({error:e.message})}
})
server.listen(38750,'127.0.0.1',poll)
}else module.exports={build,save}
