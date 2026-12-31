const {isIPv4}=require('net')
const fs=require('fs'),path=require('path')

const must=(ok,m)=>{if(!ok)throw Error(m||'入力値を確認してください')}
const privIP=s=>typeof s==='string'&&isIPv4(s)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(s)
const safeToken=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,32}$/.test(s)
const safeDesc=s=>typeof s==='string'&&/^[\x20-\x7e]{0,64}$/.test(s)&&!/[\r\n]/.test(s)
const validPort=n=>Number.isInteger(n)&&n>=1&&n<=24
const validVlanList=s=>typeof s==='string'&&/^(\d+(-\d+)?)(,\d+(-\d+)?)*$/.test(s)&&s.split(/[,\-]/).every(v=>+v>=1&&+v<=1001)
const mask='255.255.255.0'

function parseAdvanced(config){
 const c=config||''
 // 1. Port descriptions, trunk, port-security, storm-control, channel-group
 const portMeta={}
 for(let i=1;i<=24;i++){
  const sec=c.split('interface GigabitEthernet1/0/'+i+'\n')[1]?.split('\n!')[0]||''
  portMeta[i]={
   desc:sec.match(/^ description (.+)$/m)?.[1]?.trim()||'',
   mode:sec.match(/^ switchport mode (.+)$/m)?.[1]?.trim()||'default',
   trunkVlans:sec.match(/^ switchport trunk allowed vlan (.+)$/m)?.[1]?.trim()||'all',
   portSec:/^ switchport port-security$/m.test(sec),
   portSecMax:+(sec.match(/^ switchport port-security maximum (\d+)/m)?.[1]||1),
   portSecViol:sec.match(/^ switchport port-security violation (\w+)/m)?.[1]||'shutdown',
   storm:sec.match(/^ storm-control broadcast level ([\d.]+)/m)?.[1]||'',
   channelGroup:+(sec.match(/^ channel-group (\d+) mode (\w+)/m)?.[1]||0),
   channelMode:sec.match(/^ channel-group (\d+) mode (\w+)/m)?.[2]||''
  }
 }
 // 2. DHCP pools & excluded addresses
 const dhcpExcluded=[...c.matchAll(/^ip dhcp excluded-address (\S+)(?: (\S+))?$/gm)].map(m=>({start:m[1],end:m[2]||m[1]}))
 const dhcpPools=[...c.matchAll(/^ip dhcp pool (\S+)\n((?: [^\n]*\n)*)/gm)].map(m=>({
  name:m[1],
  network:m[2].match(/^ network (\S+) (\S+)/m)?.[1]||'',
  mask:m[2].match(/^ network (\S+) (\S+)/m)?.[2]||'',
  router:m[2].match(/^ default-router (\S+)/m)?.[1]||'',
  dns:m[2].match(/^ dns-server (.+)$/m)?.[1]?.trim()||''
 }))
 // 3. Extended ACLs & SVI bindings
 const acls=[...c.matchAll(/^ip access-list extended (\S+)\n((?: [^\n]*\n)*)/gm)].map(m=>({
  name:m[1],
  rules:m[2].split('\n').map(l=>l.trim()).filter(Boolean)
 }))
 const aclBindings=[...c.matchAll(/^interface Vlan(\d+)\n((?: [^\n]*\n)*)/gm)].flatMap(m=>{
  const out=[]
  for(const g of m[2].matchAll(/^ ip access-group (\S+) (in|out)$/gm))out.push({vlan:+m[1],name:g[1],dir:g[2]})
  return out
 })
 // 4. SPAN (monitor session)
 const spans={}
 for(const m of c.matchAll(/^monitor session (\d+) (source|destination) interface (Gi\S+|GigabitEthernet\S+)(?: (rx|tx|both))?$/gm)){
  const id=+m[1]
  spans[id]=spans[id]||{id,sources:[],destinations:[]}
  const portNum=+(m[3].match(/(\d+)$/)?.[1]||0)
  if(m[2]==='source')spans[id].sources.push({port:portNum,dir:m[4]||'both'})
  else spans[id].destinations.push(portNum)
 }
 return {portMeta,dhcpExcluded,dhcpPools,acls,aclBindings,spans:Object.values(spans)}
}

function build(a,x){
 const lines=[]
 if(a.kind==='portdesc'){
  must(validPort(a.id),'ポート番号は 1〜24 を指定してください')
  must(safeDesc(a.desc||''),'説明文は半角英数字・記号64文字以内で入力してください')
  lines.push('interface Gi1/0/'+a.id,a.desc?.trim()?'description '+a.desc.trim():'no description','exit')
 }else if(a.kind==='trunk'){
  must(validPort(a.id),'ポート番号は 1〜24 を指定してください')
  lines.push('interface Gi1/0/'+a.id)
  if(a.enabled){
   must(!a.vlans||a.vlans==='all'||validVlanList(a.vlans),'許可VLANは "10,20,30" や "all" 形式で入力してください')
   lines.push('switchport trunk encapsulation dot1q','switchport mode trunk')
   if(a.vlans&&a.vlans!=='all')lines.push('switchport trunk allowed vlan '+a.vlans)
   else lines.push('no switchport trunk allowed vlan')
  }else{
   lines.push('no switchport trunk allowed vlan','switchport mode access')
  }
  lines.push('exit')
 }else if(a.kind==='portsec'){
  must(validPort(a.id),'ポート番号は 1〜24 を指定してください')
  lines.push('interface Gi1/0/'+a.id)
  if(a.enabled){
   const max=Number(a.max||2),viol=a.violation||'restrict'
   must(Number.isInteger(max)&&max>=1&&max<=16,'最大MAC数は 1〜16 の整数を指定してください')
   must(['protect','restrict','shutdown'].includes(viol),'違反時動作が不正です')
   lines.push('switchport mode access','switchport port-security','switchport port-security maximum '+max,'switchport port-security violation '+viol)
  }else{
   lines.push('no switchport port-security')
  }
  if(a.storm!==undefined&&a.storm!==''){
   const pct=Number(a.storm)
   must(Number.isFinite(pct)&&pct>=1&&pct<=100,'ストーム制御は 1〜100 (%) で指定してください')
   lines.push('storm-control broadcast level '+pct.toFixed(2))
  }else if(a.storm===''){
   lines.push('no storm-control broadcast level')
  }
  lines.push('exit')
 }else if(a.kind==='dhcpPool'){
  must(safeToken(a.name),'プール名は英数字・_・-（32文字以内）で入力してください')
  if(a.remove){
   lines.push('no ip dhcp pool '+a.name)
  }else{
   must(privIP(a.network)&&a.network.endsWith('.0'),'ネットワークはプライベート /24（例 192.168.10.0）を指定してください')
   must(privIP(a.router)&&!a.router.endsWith('.0')&&!a.router.endsWith('.255'),'デフォルトゲートウェイが不正です')
   lines.push('ip dhcp pool '+a.name,'network '+a.network+' '+mask,'default-router '+a.router)
   if(a.dns){
    const dnsList=String(a.dns).trim().split(/\s+/)
    must(dnsList.length<=2&&dnsList.every(d=>isIPv4(d)),'DNSサーバーはIPv4アドレスを最大2つまで指定してください')
    lines.push('dns-server '+dnsList.join(' '))
   }
   lines.push('exit')
  }
 }else if(a.kind==='dhcpExclude'){
  must(privIP(a.start),'開始IPはプライベートIPv4を指定してください')
  must(!a.end||privIP(a.end),'終了IPはプライベートIPv4を指定してください')
  const cmd='ip dhcp excluded-address '+a.start+(a.end&&a.end!==a.start?' '+a.end:'')
  lines.push(a.remove?'no '+cmd:cmd)
 }else if(a.kind==='aclRule'){
  must(safeToken(a.name),'ACL名は英数字・_・-（32文字以内）で入力してください')
  if(a.remove){
   lines.push('no ip access-list extended '+a.name)
  }else if(a.preset==='isolate'){
   must(privIP(a.srcNet)&&a.srcNet.endsWith('.0'),'対象VLANの /24 ネットワークを指定してください')
   lines.push(
    'ip access-list extended '+a.name,
    'deny ip '+a.srcNet+' 0.0.0.255 192.168.0.0 0.0.255.255',
    'deny ip '+a.srcNet+' 0.0.0.255 10.0.0.0 0.255.255.255',
    'deny ip '+a.srcNet+' 0.0.0.255 172.16.0.0 0.15.255.255',
    'permit ip any any',
    'exit'
   )
  }else{
   must(['permit','deny'].includes(a.action),'許可(permit)または拒否(deny)を選んでください')
   must(['ip','tcp','udp','icmp'].includes(a.proto),'プロトコルが不正です')
   const okTarget=t=>t==='any'||(isIPv4(t)&&t.endsWith('.0'))||isIPv4(t)
   const fmt=t=>t==='any'?'any':t.endsWith('.0')?t+' 0.0.0.255':'host '+t
   must(okTarget(a.src)&&okTarget(a.dst),'送信元・宛先は any または IPv4 を指定してください')
   lines.push('ip access-list extended '+a.name,`${a.action} ${a.proto} ${fmt(a.src)} ${fmt(a.dst)}`,'exit')
  }
 }else if(a.kind==='aclApply'){
  must(Number.isInteger(a.vlan)&&a.vlan>=1&&a.vlan<=1001,'VLAN ID が不正です')
  must(safeToken(a.name),'ACL名が不正です')
  must(['in','out'].includes(a.dir||'in'),'方向は in または out を指定してください')
  lines.push('interface Vlan'+a.vlan,(a.remove?'no ':'')+'ip access-group '+a.name+' '+(a.dir||'in'),'exit')
 }else if(a.kind==='lacp'){
  const group=Number(a.group),ports=Array.isArray(a.ports)?a.ports.map(Number):[]
  must(Number.isInteger(group)&&group>=1&&group<=6,'チャネルグループは 1〜6 を指定してください')
  must(ports.length>=1&&ports.length<=4&&ports.every(validPort),'対象ポートは1〜4個（1〜24番）指定してください')
  const mode=a.mode||'active'
  must(['active','passive','on'].includes(mode),'LACPモードは active / passive / on を指定してください')
  for(const p of ports){
   lines.push('interface Gi1/0/'+p,a.remove?'no channel-group':'channel-group '+group+' mode '+mode,'exit')
  }
 }else if(a.kind==='span'){
  const sid=Number(a.session||1)
  must(sid===1||sid===2,'SPANセッション番号は 1 または 2 を指定してください')
  if(a.remove){
   lines.push('no monitor session '+sid)
  }else{
   must(validPort(a.src)&&validPort(a.dst)&&a.src!==a.dst,'監視元と監視先は異なるポート番号（1〜24）を指定してください')
   must(['both','rx','tx'].includes(a.dir||'both'),'監視方向が不正です')
   lines.push('no monitor session '+sid,'monitor session '+sid+' source interface Gi1/0/'+a.src+' '+(a.dir||'both'),'monitor session '+sid+' destination interface Gi1/0/'+a.dst)
  }
 }else throw Error('未対応の拡張操作です')
 return ['configure terminal',...lines,'end']
}

function diffLines(leftText,rightText){
 const a=String(leftText||'').replace(/\r/g,'').split('\n')
 const b=String(rightText||'').replace(/\r/g,'').split('\n')
 const m=a.length,n=b.length
 // Guard very large configs with prefix/suffix trimming before DP
 let s=0
 while(s<m&&s<n&&a[s]===b[s])s++
 let ea=m-1,eb=n-1
 while(ea>=s&&eb>=s&&a[ea]===b[eb]){ea--;eb--}
 const out=[]
 for(let i=0;i<s;i++)out.push({type:'same',text:a[i]})
 const aMid=a.slice(s,ea+1),bMid=b.slice(s,eb+1)
 const mm=aMid.length,nn=bMid.length
 if(mm*nn<=400000){
  const dp=Array.from({length:mm+1},()=>new Uint16Array(nn+1))
  for(let i=mm-1;i>=0;i--)for(let j=nn-1;j>=0;j--)dp[i][j]=aMid[i]===bMid[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1])
  let i=0,j=0
  while(i<mm||j<nn){
   if(i<mm&&j<nn&&aMid[i]===bMid[j]){out.push({type:'same',text:aMid[i]});i++;j++}
   else if(j<nn&&(i===mm||dp[i][j+1]>=dp[i+1][j])){out.push({type:'add',text:bMid[j]});j++}
   else{out.push({type:'del',text:aMid[i]});i++}
  }
 }else{
  for(const l of aMid)out.push({type:'del',text:l})
  for(const l of bMid)out.push({type:'add',text:l})
 }
 for(let i=ea+1;i<m;i++)out.push({type:'same',text:a[i]})
 const added=out.filter(x=>x.type==='add').length,removed=out.filter(x=>x.type==='del').length
 return {lines:out,added,removed}
}

function createStore(dirFn){
 const filePath=name=>path.join(dirFn(),name)
 const readJson=(name,fallback)=>{try{return JSON.parse(fs.readFileSync(filePath(name),'utf8'))}catch{return fallback}}
 const writeJson=(name,val)=>{fs.mkdirSync(dirFn(),{recursive:true});fs.writeFileSync(filePath(name),JSON.stringify(val,null,2))}
 return {
  getDevices:()=>readJson('devices.json',{}),
  saveDevice(mac,label,trusted=true){
   const norm=String(mac||'').toLowerCase().trim()
   must(/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/.test(norm),'MACアドレス形式（xxxx.xxxx.xxxx）が不正です')
   const map=readJson('devices.json',{})
   if(!label&&!trusted)delete map[norm]
   else map[norm]={label:String(label||'').slice(0,40),trusted:!!trusted,updatedAt:Date.now()}
   writeJson('devices.json',map)
   return map
  },
  getMetrics:()=>readJson('metrics.json',[]),
  appendMetric(sample){
   const list=readJson('metrics.json',[])
   if(list.length&&sample.time-list[list.length-1].time<25000)return list
   list.push(sample)
   const trimmed=list.slice(-2000)
   writeJson('metrics.json',trimmed)
   return trimmed
  },
  getSettings:()=>readJson('settings.json',{}),
  saveSettings(patch){
   const next={...readJson('settings.json',{}),...patch}
   writeJson('settings.json',next)
   return next
  }
 }
}

const KINDS=['portdesc','trunk','portsec','dhcpPool','dhcpExclude','aclRule','aclApply','lacp','span']
module.exports={KINDS,parseAdvanced,build,diffLines,createStore}
