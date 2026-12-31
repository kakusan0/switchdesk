const {isIPv4}=require('net')
const must=(ok,m)=>{if(!ok)throw Error(m||'入力値を確認してください')}
const host=s=>typeof s==='string'&&isIPv4(s)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(s)&&!/\.(0|255)$/.test(s)
const net=s=>s.slice(0,s.lastIndexOf('.'))
const mask='255.255.255.0'
function parse(x){
 const c=x.config
 const interfaces=[...c.matchAll(/^interface Vlan(\d+)\n((?: [^\n]*\n)*)/gm)].map(m=>{
 const addr=m[2].match(/^ ip address (\S+) (\S+)/m)
 return {id:+m[1],ip:addr?.[1]||'',mask:addr?.[2]||'',off:/^ shutdown$/m.test(m[2]),managed:!/^ ip address (dhcp|.*secondary)/m.test(m[2])}
 })
 return {routing:/^ip routing$/m.test(c),interfaces,routes:c.split('\n').filter(l=>l.startsWith('ip route ')),http:/^ip http (secure-)?server$/m.test(c)}
}
function build(a,x){
 const l=parse(x),lines=[]
 if(a.kind==='l3routing'){
 must(typeof a.enabled==='boolean'&&l.routing!==a.enabled,'現在と同じ設定です')
 lines.push(a.enabled?'ip routing':'no ip routing')
 }else if(a.kind==='l3svi'){
 must(x.vlans.some(v=>v.id===a.id)&&Number.isInteger(a.id)&&a.id>=1&&a.id<=1001,'VLANを先に作成してください')
 const old=l.interfaces.find(i=>i.id===a.id)
 must(!old||old.managed&&(!old.ip||old.mask===mask),'DHCP・複数IP・別マスクの設定を保護しています')
 lines.push('interface Vlan'+a.id)
 if(a.remove===true){must(old?.ip,'IP未設定です');lines.push('no ip address')}
 else{
 must(host(a.ip),'プライベートIPv4のホストアドレスを入力してください')
 must(!l.interfaces.some(i=>i.id!==a.id&&i.ip&&net(i.ip)===net(a.ip)),'他のVLANとネットワークが重複しています')
 must(old?.ip!==a.ip||old.off,'現在と同じ設定です')
 lines.push('ip address '+a.ip+' '+mask,'no shutdown')
 }
 lines.push('exit')
 }else if(a.kind==='l3route'){
 must(host(a.via),'次ホップはプライベートIPv4を指定してください')
 must(a.dest==='0.0.0.0'||typeof a.dest==='string'&&isIPv4(a.dest)&&a.dest.endsWith('.0')&&host(net(a.dest)+'.1'),'宛先はプライベート /24 のネットワークまたは 0.0.0.0 です')
 const prefix='ip route '+a.dest+' '+(a.dest==='0.0.0.0'?'0.0.0.0':mask)+' '
 const route=prefix+a.via
 if(a.remove===true){must(l.routes.includes(route),'削除対象がありません');lines.push('no '+route)}
 else{
 must(l.routing,'先にIPルーティングを有効にしてください')
 must(!l.routes.some(r=>r.startsWith(prefix)),'同一宛先の静的経路が存在します')
 must(l.interfaces.some(i=>!i.off&&i.mask===mask&&net(i.ip)===net(a.via)&&i.ip!==a.via),'次ホップと同じ /24 のSVIが必要です')
 must(!l.interfaces.some(i=>i.ip&&net(i.ip)===net(a.dest)),'直接接続されたネットワークです')
 lines.push(route)
 }
 }else throw Error('未対応の操作です')
 return ['configure terminal',...lines,'end']
}
function verify(a,x){
 const l=parse(x)
 if(a.kind==='l3routing')must(a.enabled===l.routing,'転送状態が一致しません')
 if(a.kind==='l3svi'){const i=l.interfaces.find(i=>i.id===a.id);must(a.remove?!i?.ip:i?.ip===a.ip&&!i.off,'SVIの状態が一致しません')}
 if(a.kind==='l3route')must(l.routes.includes('ip route '+a.dest+' '+(a.dest==='0.0.0.0'?'0.0.0.0':mask)+' '+a.via)!==!!a.remove,'経路設定が一致しません')
}
module.exports={parse,build,verify,host}
