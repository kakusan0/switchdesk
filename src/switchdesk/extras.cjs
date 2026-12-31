const dgram=require('dgram'),fs=require('fs'),path=require('path')
const {isIPv4}=require('net')

const must=(ok,m)=>{if(!ok)throw Error(m||'入力値を確認してください')}
const validPort=n=>Number.isInteger(n)&&n>=1&&n<=24
const safeToken=s=>typeof s==='string'&&/^[A-Za-z0-9_.-]{1,32}$/.test(s)
const safePass=s=>typeof s==='string'&&/^[\x21-\x7e]{8,64}$/.test(s)
const validVlanList=s=>typeof s==='string'&&/^(\d+(-\d+)?)(,\d+(-\d+)?)*$/.test(s)&&s.split(/[,\-]/).every(v=>+v>=1&&+v<=1001)

function parseMacBytes(mac){
 const hex=String(mac||'').replace(/[^0-9a-fA-F]/g,'')
 must(hex.length===12,'MACアドレスの形式が不正です')
 return Buffer.from(hex,'hex')
}

function buildMagicPacket(mac){
 const macBuf=parseMacBytes(mac)
 const pkt=Buffer.alloc(6+16*6,0xff)
 for(let i=0;i<16;i++)macBuf.copy(pkt,6+i*6)
 return pkt
}

function sendWol(mac,broadcast='255.255.255.255'){
 const pkt=buildMagicPacket(mac)
 return new Promise((resolve,reject)=>{
  const sock=dgram.createSocket('udp4')
  sock.once('error',e=>{try{sock.close()}catch{};reject(e)})
  sock.bind(()=>{
   try{
    sock.setBroadcast(true)
    sock.send(pkt,0,pkt.length,9,broadcast,err=>{
     sock.close()
     if(err)reject(err);else resolve({mac,broadcast,bytes:pkt.length})
    })
   }catch(e){try{sock.close()}catch{};reject(e)}
  })
 })
}

function parseExtras(config){
 const c=config||''
 const stpMode=c.match(/^spanning-tree mode (\S+)/m)?.[1]||'pvst'
 const qosEnabled=/^mls qos$/m.test(c)
 const dhcpSnoop=/^ip dhcp snooping$/m.test(c)
 const dhcpSnoopVlans=c.match(/^ip dhcp snooping vlan (\S+)/m)?.[1]||''
 const daiVlans=c.match(/^ip arp inspection vlan (\S+)/m)?.[1]||''
 const ntpServers=[...c.matchAll(/^ntp server (\S+)/gm)].map(m=>m[1])
 const sshEnabled=/^ip ssh version 2$/m.test(c)
 const portExtra={}
 for(let i=1;i<=24;i++){
  const sec=c.split('interface GigabitEthernet1/0/'+i+'\n')[1]?.split('\n!')[0]||''
  portExtra[i]={
   portfast:/^ spanning-tree portfast/m.test(sec),
   bpduguard:/^ spanning-tree bpduguard enable/m.test(sec),
   qosCos:sec.match(/^ mls qos cos (\d)/m)?.[1]||'',
   prioQueue:/^ priority-queue out/m.test(sec),
   snoopTrust:/^ ip dhcp snooping trust/m.test(sec),
   daiTrust:/^ ip arp inspection trust/m.test(sec)
  }
 }
 return {stpMode,qosEnabled,dhcpSnoop,dhcpSnoopVlans,daiVlans,ntpServers,sshEnabled,portExtra}
}

function build(a,x){
 const lines=[]
 if(a.kind==='stp'){
  if(a.mode){
   must(['rapid-pvst','pvst'].includes(a.mode),'STPモードは rapid-pvst または pvst を指定してください')
   lines.push('spanning-tree mode '+a.mode)
  }
  if(a.port){
   must(validPort(a.port),'ポート番号は 1〜24 を指定してください')
   lines.push('interface Gi1/0/'+a.port)
   lines.push(a.portfast?'spanning-tree portfast':'no spanning-tree portfast')
   lines.push(a.bpduguard?'spanning-tree bpduguard enable':'no spanning-tree bpduguard enable')
   lines.push('exit')
  }
  must(lines.length,'STP設定項目を指定してください')
 }else if(a.kind==='qos'){
  if(typeof a.global==='boolean')lines.push(a.global?'mls qos':'no mls qos')
  if(a.port){
   must(validPort(a.port),'ポート番号は 1〜24 を指定してください')
   const cos=Number(a.cos)
   lines.push('interface Gi1/0/'+a.port)
   if(a.remove){
    lines.push('no mls qos cos','no mls qos cos override','no priority-queue out')
   }else{
    must(Number.isInteger(cos)&&cos>=0&&cos<=7,'CoS優先度は 0〜7 を指定してください（ゲーム/通話推奨: 5）')
    lines.push('mls qos cos '+cos,'mls qos cos override','priority-queue out')
   }
   lines.push('exit')
  }
  must(lines.length,'QoS設定項目を指定してください')
 }else if(a.kind==='snooping'){
  if(a.remove){
   lines.push('no ip dhcp snooping')
   if(a.vlans&&validVlanList(a.vlans))lines.push('no ip arp inspection vlan '+a.vlans)
  }else{
   must(validVlanList(a.vlans||'1'),'対象VLANリストが不正です（例: 1,10,20,30）')
   lines.push('ip dhcp snooping','ip dhcp snooping vlan '+(a.vlans||'1'),'no ip dhcp snooping information option')
   if(a.dai)lines.push('ip arp inspection vlan '+(a.vlans||'1'))
   if(a.trustPort){
    must(validPort(a.trustPort),'信頼ポート番号が不正です')
    lines.push('interface Gi1/0/'+a.trustPort,'ip dhcp snooping trust')
    if(a.dai)lines.push('ip arp inspection trust')
    lines.push('exit')
   }
  }
 }else if(a.kind==='ntp'){
  must(safeToken(a.server)&&(isIPv4(a.server)||/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(a.server)),'NTPサーバーのIPまたはホスト名が不正です')
  if(a.remove){
   lines.push('no ntp server '+a.server)
  }else{
   lines.push('clock timezone JST 9','service timestamps log datetime localtime msec','ntp server '+a.server)
  }
 }else if(a.kind==='sshSetup'){
  must(safeToken(a.hostname||'Switch3750G'),'ホスト名が不正です')
  must(safeToken(a.domain||'home.local'),'ドメイン名が不正です')
  must(safeToken(a.username),'ユーザー名は英数字・_・-で指定してください')
  must(safePass(a.password),'パスワードは8〜64文字の半角英数字・記号で指定してください')
  lines.push(
   'hostname '+(a.hostname||'Switch3750G'),
   'ip domain-name '+(a.domain||'home.local'),
   'username '+a.username+' privilege 15 secret '+a.password,
   'ip ssh version 2',
   'line vty 0 15',
   'transport input ssh',
   'login local',
   'exit'
  )
 }else if(a.kind==='homeWizard'){
  const vlans=[
   {id:10,name:'HOME',ip:'192.168.10.1',ports:[2,3,4,5,6]},
   {id:20,name:'GAME',ip:'192.168.20.1',ports:[7,8,9,10]},
   {id:30,name:'IOT',ip:'192.168.30.1',ports:[11,12,13,14]},
   {id:40,name:'SERVER',ip:'192.168.40.1',ports:[15,16,17,18]},
   {id:99,name:'MGMT',ip:'192.168.99.1',ports:[23]}
  ]
  lines.push('vtp mode transparent')
  for(const v of vlans)lines.push('vlan '+v.id,'name '+v.name,'exit')
  if(a.assignPorts!==false){
   for(const v of vlans){
    for(const p of v.ports)lines.push('interface Gi1/0/'+p,'description '+v.name,'switchport mode access','switchport access vlan '+v.id,'spanning-tree portfast','exit')
   }
  }
  if(a.enableL3){
   lines.push('ip routing')
   for(const v of vlans)lines.push('interface Vlan'+v.id,'ip address '+v.ip+' 255.255.255.0','no shutdown','exit')
  }
  if(a.isolateIot){
   lines.push(
    'ip access-list extended IOT_ISOLATE',
    'deny ip 192.168.30.0 0.0.0.255 192.168.10.0 0.0.0.255',
    'deny ip 192.168.30.0 0.0.0.255 192.168.40.0 0.0.0.255',
    'deny ip 192.168.30.0 0.0.0.255 192.168.99.0 0.0.0.255',
    'permit ip any any',
    'exit',
    'interface Vlan30',
    'ip access-group IOT_ISOLATE in',
    'exit'
   )
  }
 }else throw Error('未対応の拡張操作です')
 return ['configure terminal',...lines,'end']
}

function parseSyslog(raw){
 return String(raw||'').split('\n').filter(l=>/%[A-Z0-9_]+-\d-[A-Z0-9_]+:/.test(l)).slice(-150).reverse().map(line=>{
  const sev=+(line.match(/%[A-Z0-9_]+-(\d)-/)?.[1]??6)
  return {sev,line:line.trim()}
 })
}

function parseTopology(state,cdpRaw,learned,devices){
 const cdp=[]
 for(const block of String(cdpRaw||'').split(/-------------------------/)){
  const dev=block.match(/Device ID:\s*(.+)/)?.[1]?.trim()
  const local=block.match(/Interface:\s*([^,\n]+)/)?.[1]?.trim()
  const remote=block.match(/Port ID \(outgoing port\):\s*(.+)/)?.[1]?.trim()
  const platform=block.match(/Platform:\s*([^,\n]+)/)?.[1]?.trim()
  if(dev&&local)cdp.push({device:dev,localPort:local,remotePort:remote||'',platform:platform||''})
 }
 const nodes=state.ports.filter(p=>p.status==='connected').map(p=>{
  const portLearned=(learned||[]).filter(m=>m.port.endsWith('/'+p.id)).map(m=>({
   mac:m.mac,label:devices?.[m.mac]?.label||m.label||m.mac,trusted:!!devices?.[m.mac]?.trusted
  }))
  const neigh=cdp.find(c=>c.localPort.endsWith('/'+p.id))
  return {port:p.id,desc:p.desc||'',vlan:p.vlan,speed:p.speed,neighbor:neigh||null,devices:portLearned}
 })
 return {switchName:'Catalyst 3750G',vlans:state.vlans,activePorts:nodes,cdp}
}

function isQuietTime(now,startOff,endOff){
 const toMin=s=>{const [h,m]=String(s||'00:00').split(':').map(Number);return (h||0)*60+(m||0)}
 const cur=now.getHours()*60+now.getMinutes()
 const st=toMin(startOff),en=toMin(endOff)
 if(st===en)return false
 return st<en?(cur>=st&&cur<en):(cur>=st||cur<en)
}

function buildHtmlReport(data){
 const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const rows=(data.ports||[]).map(p=>`<tr><td>Gi1/0/${p.id}</td><td>${esc(p.desc||'')}</td><td>${esc(p.status)}</td><td>${esc(p.vlan)}</td><td>${esc(p.speed)}</td></tr>`).join('')
 return `<!doctype html><html lang="ja"><meta charset="utf-8"><title>SwitchDesk 診断レポート</title>
<style>body{font:14px "Yu Gothic UI",sans-serif;max-width:960px;margin:24px auto;padding:0 16px;color:#14273e}table{width:100%;border-collapse:collapse}td,th{border:1px solid #d5dfe8;padding:6px 8px;text-align:left}pre{background:#10233a;color:#baf6de;padding:12px;border-radius:8px;overflow:auto}</style>
<h1>Catalyst 3750G 診断レポート</h1><p>出力日時: ${esc(new Date().toLocaleString('ja-JP'))}</p>
<h2>ポート一覧</h2><table><thead><tr><th>ポート</th><th>ラベル</th><th>状態</th><th>VLAN</th><th>速度</th></tr></thead><tbody>${rows}</tbody></table>
<h2>ハードウェア / 環境</h2><pre>${esc(data.info||'')}\n${esc(data.env||'')}</pre>
<h2>Syslog（直近）</h2><pre>${esc((data.syslog||[]).map(s=>s.line).join('\n'))}</pre></html>`
}

function calcSubnet(input){
 const m=String(input||'').trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/)
 must(m,'CIDR形式（例 192.168.10.0/24）で入力してください')
 const ipStr=m[1],prefix=+m[2]
 must(isIPv4(ipStr)&&prefix>=8&&prefix<=30,'IPv4アドレスとプレフィックス（/8〜/30）を確認してください')
 const toInt=s=>s.split('.').reduce((a,b)=>((a<<8)|(+b))>>>0,0)
 const toStr=n=>[(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255].join('.')
 const ip=toInt(ipStr)
 const mask=prefix===0?0:(0xffffffff<<(32-prefix))>>>0
 const wild=(~mask)>>>0
 const network=(ip&mask)>>>0
 const broadcast=(network|wild)>>>0
 const firstHost=(network+1)>>>0
 const lastHost=(broadcast-1)>>>0
 const hosts=Math.max(0,(broadcast-network)-1)
 const dhcpExEnd=hosts>=30?(network+20)>>>0:firstHost
 const dhcpStart=hosts>=30?(network+21)>>>0:Math.min(lastHost,(firstHost+1)>>>0)
 return {
  cidr:`${toStr(network)}/${prefix}`,
  prefix,
  network:toStr(network),
  mask:toStr(mask),
  wildcard:toStr(wild),
  broadcast:toStr(broadcast),
  gateway:toStr(firstHost),
  firstHost:toStr(firstHost),
  lastHost:toStr(lastHost),
  hosts,
  dhcpExcludeStart:toStr(firstHost),
  dhcpExcludeEnd:toStr(dhcpExEnd),
  dhcpRange:`${toStr(dhcpStart)} - ${toStr(lastHost)}`,
  aclExpr:`${toStr(network)} ${toStr(wild)}`
 }
}

const KINDS=['stp','qos','snooping','ntp','sshSetup','homeWizard']
module.exports={KINDS,build,buildMagicPacket,sendWol,parseExtras,parseSyslog,parseTopology,isQuietTime,buildHtmlReport,calcSubnet}
