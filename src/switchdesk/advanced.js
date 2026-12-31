let advData
function fillPortSelect(id,def=1){
 const el=$(id)
 if(!el||el.options.length===24)return
 el.innerHTML=Array.from({length:24},(_,i)=>'<option value="'+(i+1)+'">Gi1/0/'+(i+1)+'</option>').join('')
 el.value=String(def)
}
async function advInspect(){
 if(working)return toast('現在処理中です')
 working=true
 $('advStatus').textContent='実機から拡張設定を読み込んでいます…'
 try{
  const x=await api({kind:'advInspect'})
  advData=x
  fillPortSelect('trunkPort',24);fillPortSelect('secPort',2);fillPortSelect('spanSrc',2);fillPortSelect('spanDst',23)
  fillPortSelect('stpPort',2);fillPortSelect('qosPort',7);fillPortSelect('snoopTrust',1);fillPortSelect('schPort',7)
  if(x.extras){
   $('stpMode').value=x.extras.stpMode==='rapid-pvst'?'rapid-pvst':'pvst'
   $('stpView').textContent='現在のSTPモード: '+x.extras.stpMode
   $('qosView').textContent='MLS QoS: '+(x.extras.qosEnabled?'有効':'無効')
   $('snoopView').textContent='DHCP Snooping: '+(x.extras.dhcpSnoop?'有効 (VLAN '+(x.extras.dhcpSnoopVlans||'-')+')':'無効')+' / DAI VLAN: '+(x.extras.daiVlans||'なし')
  }
  renderSchedules(x.schedules||[])
  $('aclVlan').innerHTML=(x.vlans||[]).map(v=>'<option value="'+v.id+'">VLAN '+v.id+' ・ '+esc(v.name)+'</option>').join('')
  const pools=x.dhcpPools.map(p=>`${p.name}: ${p.network} / GW ${p.router}${p.dns?' / DNS '+p.dns:''}`).join('\n')||'（プールなし）'
  const ex=x.dhcpExcluded.map(e=>e.start+(e.end!==e.start?' - '+e.end:'')).join(', ')||'なし'
  $('dhcpView').textContent=`[プール]\n${pools}\n\n[除外アドレス] ${ex}\n\n[リース一覧]\n${x.bindings||'（リースなし）'}`
  const acls=x.acls.map(a=>`${a.name}\n  `+a.rules.join('\n  ')).join('\n\n')||'（ACLなし）'
  const binds=x.aclBindings.map(b=>`Vlan${b.vlan}: ${b.name} (${b.dir})`).join('\n')||'（適用なし）'
  $('aclView').textContent=`[ACL一覧]\n${acls}\n\n[SVI適用]\n${binds}`
  const lacps=Object.entries(x.portMeta).filter(([,m])=>m.channelGroup).map(([p,m])=>`Gi1/0/${p} -> Port-channel${m.channelGroup} (${m.channelMode})`).join('\n')||'（LACP未設定）'
  $('lacpView').textContent=lacps
  const spans=x.spans.map(s=>`Session ${s.id}: 元 [${s.sources.map(o=>'Gi1/0/'+o.port+'('+o.dir+')').join(', ')}] -> 先 [${s.destinations.map(o=>'Gi1/0/'+o).join(', ')}]`).join('\n')||'（SPAN未設定）'
  $('spanView').textContent=spans
  syncPortControls()
  $('advStatus').textContent='取得 '+clock(Date.now())+'　・　DHCPプール '+x.dhcpPools.length+' 件 / ACL '+x.acls.length+' 件 / SPAN '+x.spans.length+' 件'
 }catch(e){$('advStatus').textContent=e.message}
 finally{working=false}
}
function syncPortControls(){
 if(!advData)return
 const tm=advData.portMeta[+$('trunkPort').value]
 if(tm)$('trunkVlans').value=tm.trunkVlans||'all'
 const sm=advData.portMeta[+$('secPort').value]
 if(sm){$('secMax').value=sm.portSecMax||2;$('secViol').value=sm.portSecViol||'restrict';$('secStorm').value=sm.storm||''}
}
$('adv').addEventListener('click',advInspect)
$('advRefresh').onclick=advInspect
$('trunkPort').onchange=syncPortControls
$('secPort').onchange=syncPortControls

$('dhcpAdd').onclick=()=>act({kind:'dhcpPool',name:$('dhcpName').value.trim(),network:$('dhcpNet').value.trim(),router:$('dhcpGw').value.trim(),dns:$('dhcpDns').value.trim()})
$('dhcpDel').onclick=()=>act({kind:'dhcpPool',name:$('dhcpName').value.trim(),remove:true})
$('dhcpExAdd').onclick=()=>act({kind:'dhcpExclude',start:$('dhcpExStart').value.trim(),end:$('dhcpExEnd').value.trim()})
$('dhcpExDel').onclick=()=>act({kind:'dhcpExclude',start:$('dhcpExStart').value.trim(),end:$('dhcpExEnd').value.trim(),remove:true})

$('aclPreset').onclick=()=>act({kind:'aclRule',name:$('aclName').value.trim(),preset:'isolate',srcNet:$('aclSrcNet').value.trim()})
$('aclDel').onclick=()=>act({kind:'aclRule',name:$('aclName').value.trim(),remove:true})
$('aclApply').onclick=()=>act({kind:'aclApply',vlan:+$('aclVlan').value,name:$('aclName').value.trim(),dir:$('aclDir').value})
$('aclUnapply').onclick=()=>act({kind:'aclApply',vlan:+$('aclVlan').value,name:$('aclName').value.trim(),dir:$('aclDir').value,remove:true})

$('trunkOn').onclick=()=>act({kind:'trunk',id:+$('trunkPort').value,enabled:true,vlans:$('trunkVlans').value.trim()||'all'})
$('trunkOff').onclick=()=>act({kind:'trunk',id:+$('trunkPort').value,enabled:false})

$('secApply').onclick=()=>act({kind:'portsec',id:+$('secPort').value,enabled:true,max:+$('secMax').value,violation:$('secViol').value,storm:$('secStorm').value.trim()})
$('secOff').onclick=()=>act({kind:'portsec',id:+$('secPort').value,enabled:false,storm:''})

$('lacpApply').onclick=()=>act({kind:'lacp',group:+$('lacpGroup').value,mode:$('lacpMode').value,ports:$('lacpPorts').value.split(',').map(s=>+s.trim()).filter(Boolean)})
$('lacpDel').onclick=()=>act({kind:'lacp',group:+$('lacpGroup').value,ports:$('lacpPorts').value.split(',').map(s=>+s.trim()).filter(Boolean),remove:true})

$('spanApply').onclick=()=>act({kind:'span',session:+$('spanSid').value,src:+$('spanSrc').value,dst:+$('spanDst').value,dir:$('spanDir').value})
$('spanDel').onclick=()=>act({kind:'span',session:+$('spanSid').value,remove:true})

$('stpApply').onclick=()=>act({kind:'stp',mode:$('stpMode').value,port:+$('stpPort').value,portfast:$('stpFast').checked,bpduguard:$('stpBpdu').checked})
$('qosApply').onclick=()=>act({kind:'qos',global:true,port:+$('qosPort').value,cos:+$('qosCos').value})
$('qosRemove').onclick=()=>act({kind:'qos',port:+$('qosPort').value,remove:true})
$('snoopApply').onclick=()=>act({kind:'snooping',vlans:$('snoopVlans').value.trim(),trustPort:+$('snoopTrust').value,dai:$('snoopDai').checked})
$('snoopDel').onclick=()=>act({kind:'snooping',vlans:$('snoopVlans').value.trim(),remove:true})

function renderSchedules(list){
 $('schList').innerHTML=list.map(s=>'<div class="row kv"><span>Gi1/0/'+s.port+' · '+esc(s.startOff)+'〜'+esc(s.endOff)+' 停止 '+(s.label?'('+esc(s.label)+')':'')+'</span><button class="danger" data-sch-del="'+s.port+'">削除</button></div>').join('')||'<p>登録済みスケジュールはありません。</p>'
}
$('schAdd').onclick=async()=>{
 try{
  const r=await api({kind:'schedules',add:true,port:+$('schPort').value,startOff:$('schStart').value,endOff:$('schEnd').value,label:$('schLabel').value.trim()})
  renderSchedules(r.schedules||[]);toast('スケジュールを登録しました')
 }catch(e){toast(e.message,10000)}
}
$('schList').onclick=async e=>{
 const p=+e.target.dataset.schDel;if(!p)return
 try{const r=await api({kind:'schedules',removePort:p});renderSchedules(r.schedules||[]);toast('スケジュールを削除しました')}
 catch(err){toast(err.message,10000)}
}
$('confirm').addEventListener('click',()=>{if(!$('adv').classList.contains('on'))return;const t=setInterval(()=>{if(!working){clearInterval(t);advInspect()}},700)})
