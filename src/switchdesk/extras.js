let lastSyslog=[]
function renderSyslog(){
 const q=($('logFilter')?.value||'').trim().toLowerCase()
 const list=q?lastSyslog.filter(x=>x.line.toLowerCase().includes(q)):lastSyslog
 $('syslogView').textContent=list.map(x=>`[Lv.${x.sev}] ${x.line}`).join('\n')||'該当するログはありません'
}
async function loadSyslog(){
 if(working)return toast('処理中です')
 working=true
 try{
  const r=await api({kind:'syslog'})
  $('clockView').textContent='本体時刻：'+(r.clock||'未取得')
  lastSyslog=r.entries||[]
  renderSyslog()
 }catch(e){toast(e.message,10000)}
 finally{working=false}
}
$('logRefresh').onclick=loadSyslog
$('logFilter').oninput=renderSyslog
$('ntpAdd').onclick=()=>act({kind:'ntp',server:$('ntpServer').value.trim()})
$('ntpDel').onclick=()=>act({kind:'ntp',server:$('ntpServer').value.trim(),remove:true})

$('trSave').onclick=async()=>{
 try{
  const r=await api({kind:'setTransport',mode:$('trMode').value,comPort:$('comSelect').value,sshHost:$('sshHost').value.trim(),sshUser:$('sshUser').value.trim()})
  $('subTitle').textContent='WS-C3750G-24T-E　 /　 '+(r.transport.mode==='ssh'?'SSH '+r.transport.sshHost:'USB コンソール '+r.current)
  toast('接続方式を切り替えました')
 }catch(e){toast(e.message,12000)}
}
$('sshSetupBtn').onclick=()=>act({kind:'sshSetup',hostname:$('sshNewHost').value.trim(),domain:$('sshDomain').value.trim(),username:$('sshNewUser').value.trim(),password:$('sshNewPass').value})

$('wizRun').onclick=()=>act({kind:'homeWizard',assignPorts:$('wizPorts').checked,enableL3:$('wizL3').checked,isolateIot:$('wizIot').checked})
$('repHtml').onclick=()=>act({kind:'report',format:'html'})
$('repJson').onclick=()=>act({kind:'report',format:'json'})

$('cliForm').onsubmit=async e=>{
 e.preventDefault()
 const command=$('cliInput').value.trim()
 if(!command)return
 if(working)return toast('処理中です')
 working=true
 try{
  const r=await api({kind:'cli',command})
  $('cliOut').textContent='$ '+command+'\n'+(r.output||'（出力なし）')
  $('cliInput').value=''
 }catch(e){$('cliOut').textContent='エラー: '+e.message}
 finally{working=false}
}

async function loadTopology(){
 if(working)return toast('処理中です')
 working=true
 try{
  const t=await api({kind:'topology'})
  const ports=t.activePorts||[]
  const w=Math.max(680,ports.length*150+60),h=280
  let svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="max-width:100%;height:auto;font-family:'Yu Gothic UI',sans-serif">`
  const cx=w/2
  svg+=`<rect x="${cx-115}" y="18" width="230" height="52" rx="12" fill="#10233a" stroke="#15c4ad" stroke-width="2"/>`
  svg+=`<text x="${cx}" y="41" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700">Cisco Catalyst 3750G</text>`
  svg+=`<text x="${cx}" y="59" text-anchor="middle" fill="#69efd4" font-size="11">接続中ポート: ${ports.length} / VLAN: ${(t.vlans||[]).length}</text>`
  if(!ports.length){
   svg+=`<text x="${cx}" y="140" text-anchor="middle" fill="#607288" font-size="13">接続中のポートはありません</text>`
  }else{
   ports.forEach((p,i)=>{
    const nx=80+i*((w-160)/Math.max(1,ports.length-1))
    svg+=`<line x1="${cx}" y1="70" x2="${nx}" y2="145" stroke="#15c4ad" stroke-width="2"/>`
    svg+=`<rect x="${nx-64}" y="145" width="128" height="96" rx="10" fill="#fafcfe" stroke="#85dac9" stroke-width="1.5"/>`
    svg+=`<text x="${nx}" y="166" text-anchor="middle" fill="#10233a" font-size="12" font-weight="700">Gi1/0/${p.port} (V${esc(p.vlan)})</text>`
    const sub=p.neighbor?p.neighbor.device:(p.desc||p.speed)
    svg+=`<text x="${nx}" y="184" text-anchor="middle" fill="#087970" font-size="11">${esc(String(sub).slice(0,18))}</text>`
    const devs=(p.devices||[]).slice(0,2).map(d=>d.label).join(', ')||'端末待機'
    svg+=`<text x="${nx}" y="206" text-anchor="middle" fill="#516276" font-size="10">${esc(devs.slice(0,20))}</text>`
    svg+=`<text x="${nx}" y="226" text-anchor="middle" fill="#607288" font-size="10">${esc(p.speed)}</text>`
   })
  }
  svg+='</svg>'
  $('topoBox').innerHTML=svg
 }catch(e){$('topoBox').textContent='構成図の取得に失敗しました: '+e.message}
 finally{working=false}
}
$('topoRefresh').onclick=loadTopology
$('tools').addEventListener('click',()=>{if($('topoBox').textContent.includes('押してください'))loadTopology()})
