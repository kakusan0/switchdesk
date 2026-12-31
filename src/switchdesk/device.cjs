const {SerialPort}=require('serialport')
let port,buf='',prompt,ready=false
const sleep=t=>new Promise(r=>setTimeout(r,t))
async function cmd(c){
 buf=''
 port.write(c+'\r')
 for(let i=0;i<300;i++){
 await sleep(50)
 if(!port.isOpen)break
 if(/(?:^|\n)[\w.-]+(?:\(config[^)]*\))?[>#]\s*$/.test(buf)){
 const s=buf.replace(/\r/g,'').trimEnd()
 prompt=s.split('\n').pop()
 if(/% (Invalid|Incomplete|Ambiguous|Error|Failed|Access|VLAN creation|Command rejected|Authorization|Not allowed)/i.test(s))throw Error('IOSがコマンドを拒否しました '+c)
 return s.split('\n').slice(1,-1).join('\n')
 }
 if(/Password:|Username:|\[yes\/no\]:\s*$/i.test(buf))throw Error('コンソールでログインまたは初期設定を完了してください')
 }
 throw Error('COM4 の応答待ちがタイムアウトしました')
}
async function connect(){
 if(!port?.isOpen){
 ready=false
 port=new SerialPort({path:'COM4',baudRate:9600,autoOpen:false})
 port.on('data',d=>buf+=d.toString('ascii'))
 port.on('error',()=>ready=false)
 await new Promise((ok,no)=>port.open(e=>e?no(Error('COM4 を開けません。USB接続と他の端末ソフトを確認してください')):ok()))
 }
 if(ready)return
 await cmd('')
 if(prompt.includes('('))await cmd('end')
 if(prompt.endsWith('>'))await cmd('enable')
 if(!prompt.endsWith('#'))throw Error('特権モードに移れません')
 await cmd('terminal length 0')
 const id=await cmd('show version | include System serial number')
 const model=await cmd('show version | include Model number')
 if(!model.includes('WS-C3750G-24T-E'))throw Error('対応機種は WS-C3750G-24T-E です')
 if(module.exports.bindDevice)module.exports.bindDevice(id.match(/System serial number\s*:\s*([A-Z0-9]+)/i)?.[1]||'')
 ready=true
}
async function read(full=false){
 const ports=[],vlans=[]
 for(const line of (await cmd('show interfaces status')).split('\n')){
 const m=line.match(/^Gi1\/0\/(\d+)\s+.*?\b(connected|notconnect|disabled|err-disabled|inactive|suspended|monitoring|notconnect:.*?|faulty)\s+(\S+)\s+(\S+)\s+(\S+)/)
 if(m)ports.push({id:+m[1],status:m[2],vlan:m[3],duplex:m[4],speed:m[5]})
 }
 if(ports.length!==24||ports.some((p,i)=>p.id!==i+1))throw Error('24ポートの取得が不完全です')
 const rows=[...(await cmd('show interfaces counters')).matchAll(/^\s*Gi1\/0\/(\d+)\s+(\d+)\s+\d+\s+\d+\s+\d+/gm)]
 if(rows.length!==48||rows.some((m,i)=>+m[1]!==i%24+1))throw Error('通信量の取得が不完全です')
 ports.forEach((p,i)=>{p.rx=+rows[i][2];p.tx=+rows[i+24][2]})
 for(const m of (await cmd('show vlan brief')).matchAll(/^(\d+)\s+(\S+)\s+(\S+)/gm))if(+m[1]<=1001)vlans.push({id:+m[1],name:m[2]})
 const vtp=(await cmd('show vtp status | include Operating')).match(/Mode\s*:\s*(\w+)/)?.[1]
 if(!vtp||!vlans.some(v=>v.id===1))throw Error('VLAN情報を取得できません')
 const data={ports,vlans,vtp,time:Date.now()}
 if(full){
 const raw=await cmd('show running-config')
 const config=raw.slice(raw.indexOf('Current configuration')).split('\n').slice(1).join('\n').trim()
 if(!config.endsWith('\nend')||!config.includes('version '))throw Error('設定の読み込みが不完全です')
 data.config=config
 for(const p of ports){
 const section=config.split('interface GigabitEthernet1/0/'+p.id+'\n')[1]?.split('\n!')[0]
 if(section===undefined)throw Error('ポート設定を読み取れません')
 p.mode=section.match(/^ switchport mode (.+)$/m)?.[1]||'default'
 p.access=+(section.match(/^ switchport access vlan (\d+)/m)?.[1]||1)
 p.off=/^ shutdown$/m.test(section)
 }
 }
 return data
}
async function apply(lines){
 try{
 for(const line of lines){
 if(line==='write memory'){
 if(!(await cmd(line)).includes('[OK]'))throw Error('保存を確認できません')
 }else await cmd(line)
 }
 }finally{if(prompt?.includes('('))await cmd('end')}
}
module.exports={connect,read,apply,cmd,reset:()=>ready=false}

