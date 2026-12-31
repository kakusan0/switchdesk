let l3data
const chooseIP=()=>{$('addr').value=l3data?.interfaces.find(i=>i.id===+$('svi').value)?.ip||''}
async function inspect(probe=false){
 if(working)return toast('現在処理中です')
 working=true
 $('netStatus').textContent='本体から設定と経路を読み込んでいます…'
 $('result').hidden=true
 try{
 const x=await api(probe?{kind:'probe',id:+$('source').value,target:$('target').value}:{kind:'inspect'})
 l3data=x
 $('routing').textContent=x.routing?'有効':'無効'
 $('flip').disabled=false
 $('flip').textContent=x.routing?'無効化を確認':'有効化を確認'
 $('warning').textContent=(x.http?'本体のWeb管理サービスが有効です。IPを設定する前に管理アクセスを制限してください。 ':'')+'IP転送を有効にすると、ACLで制限していないVLAN間は相互に通信できます。'
 for(const name of ['svi','source']){
 let el=$(name),last=el.value
 el.innerHTML=name==='svi'?(S?.vlans||[]).map(v=>'<option value="'+v.id+'">VLAN '+v.id+' ・ '+esc(v.name)+'</option>').join(''):x.interfaces.filter(i=>i.ip).map(i=>'<option value="'+i.id+'">VLAN '+i.id+' ・ '+esc(i.ip)+'</option>').join('')||'<option value="">送信元IPなし</option>'
 if([...el.options].some(o=>o.value===last))el.value=last
 }
 chooseIP()
 $('probe').disabled=!$('source').value
 $('table').textContent=[x.brief,x.routes.join('\n'),x.table||'有効な経路はありません'].filter(Boolean).join('\n\n')
 $('netStatus').textContent='取得 '+clock(Date.now())+'　・　設定済みの静的経路 '+x.routes.length+' 件　・　1番ポート '+(S?.ports[0].status==='connected'?'接続中（接続先未確認）':'リンクなし')
 if(x.result){$('result').hidden=false;$('result').textContent=x.result}
 }catch(e){$('netStatus').textContent=e.message}
 finally{working=false}
}
$('network').addEventListener('click',()=>inspect())
$('inspect').onclick=()=>inspect()
$('probe').onclick=()=>inspect(true)
$('svi').onchange=chooseIP
$('flip').onclick=()=>act({kind:'l3routing',enabled:!l3data.routing})
for(let remove of [true,false]){
 $(remove?'unsetip':'setip').onclick=()=>act({kind:'l3svi',id:+$('svi').value,ip:$('addr').value.trim(),remove})
 $(remove?'routedel':'routeadd').onclick=()=>act({kind:'l3route',dest:$('dest').value.trim(),via:$('via').value.trim(),remove})
}
$('confirm').addEventListener('click',()=>{if(!$('network').classList.contains('on'))return;const t=setInterval(()=>{if(!working){clearInterval(t);inspect()}},700)})
async function health(){
 if(working)return toast('処理中です。完了後に再取得してください')
 working=true
 $('healthStamp').textContent='実機から読み取っています…'
 try{
 const x=await api({kind:'health'}); drawUsage(x.usage)
 $('hardware').textContent=x.info+'\n'+x.env
 $('healthSummary').innerHTML=['FAN','TEMPERATURE'].map((s,i)=>'<h3>'+(i?'温度':'ファン')+'　'+(x.env.includes(s+' is OK')?'正常':'詳細を確認')+'</h3>').join('')
 $('learned').innerHTML=[...x.mac.matchAll(/^\s*(\d+)\s+([\da-f.]+)\s+DYNAMIC\s+([\w/.-]+)/gim)].map(m=>'<tr><td>'+m[1]+'</td><td>'+m[2]+'</td><td>'+m[3]+'</td></tr>').join('')||'<tr><td colspan="3">学習済みの端末はありません</td></tr>'
 $('errors').textContent=x.errors
 $('healthStamp').textContent='取得 '+stamp(Date.now())+'　・　使用率は約30秒ごとに更新、その他は手動更新'
 }catch(e){$('healthStamp').textContent=e.message}
 finally{working=false}
}
$('health').addEventListener('click',health)
$('healthRefresh').onclick=health

function drawUsage(u){
 const mb=n=>(n/1048576).toFixed(2)+' MiB'
 const gauge=(name,p,detail)=>{
 const color=p>=90?'#ba502b':p>=75?'#b47c10':'#00877b'
 return '<div style="border:1px solid #dce3eb;border-radius:11px;padding:15px;background:#fafcfe"><b>'+esc(name)+'</b><div class="metric" style="color:'+color+'">'+p.toFixed(1)+'%</div><div style="margin:10px 0;background:#dce6ed;height:8px;border-radius:8px"><div style="height:8px;border-radius:8px;background:'+color+';width:'+Math.min(100,p)+'%"></div></div><small>'+detail+'</small></div>'
 }
 let cards=[]
 if(u.cpu)cards.push(gauge('CPU ・ 5秒平均',u.cpu[0],'1分 '+u.cpu[2]+'%　5分 '+u.cpu[3]+'%<br>割り込み '+u.cpu[1]+'%'))
 const memory=(title,m)=>{if(m&&m.total>0)cards.push(gauge(title,m.used*100/m.total,'使用 '+mb(m.used)+' / '+mb(m.total)+'<br>空き '+mb(m.free)))}
 for(const m of u.pools)memory(({Processor:'処理用メモリー','I/O':'入出力メモリー','Driver te':'ドライバー用メモリー'})[m.name]||m.name,m)
 memory('フラッシュ',u.flash)
 const tc=[...u.cam.matchAll(/^\s*(Unicast mac addresses|IPv4 security aces):\s+\d+\/(\d+)\s+\d+\/(\d+)/gmi)]
 for(const t of tc)if(+t[2])cards.push(gauge(t[1].startsWith('Unicast')?'MAC転送テーブル':'IPv4 セキュリティ規則',100*t[3]/t[2],'ASIC 0 ・ 使用 '+t[3]+' / '+t[2]+' 件<br>TCAM 参考値（Values）'))
 $('usage').innerHTML='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(213px,1fr));gap:12px">'+(cards.join('')||'使用率を取得できません')+'</div><small>取得 '+clock(u.time)+'　・　メモリーはIOSの用途別領域です。搭載RAM全体の使用率とは異なります。</small>'+(u.flash&&u.flash.free/u.flash.total<0.1?'<div class="warn">フラッシュの空きが10%未満です。IOSや設定ファイルを削除しないでください。</div>':'')
 $('cam').textContent=u.cam||'この機器では取得できません'
}
setInterval(async()=>{
 if(working||offline||stopped||!$('health').classList.contains('on')||document.hidden)return
 try{drawUsage(await api({kind:'usage'}))}catch(e){$('healthStamp').textContent='更新失敗　'+e.message}
},30000)
