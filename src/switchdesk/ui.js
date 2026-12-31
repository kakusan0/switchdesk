const $=id=>document.getElementById(id),key=document.currentScript.nonce
let S,H=[],sel=2,working=false,offline=true,timer,plan,stopped=false,lastFilesKey=''
const lab={connected:'接続中',notconnect:'未接続',disabled:'無効','err-disabled':'エラー停止',inactive:'非アクティブ'}
const stamp=t=>new Date(+t).toLocaleString('ja-JP'),clock=t=>new Date(t).toLocaleTimeString('ja-JP')
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
async function api(a){
 const r=await fetch(a?'/action':'/state',{method:a?'POST':'GET',headers:{'X-Key':key},body:a?JSON.stringify(a):undefined})
 const data=await r.json();if(data.error)throw Error(data.error);return data
}
function toast(s,t=6000){clearTimeout(timer);$('msg').hidden=false;$('msg').textContent=s;timer=setTimeout(()=>$('msg').hidden=true,t)}
function notifyDesktop(al){
 if(window.chrome?.webview)window.chrome.webview.postMessage('notify:'+JSON.stringify(al))
 toast(al.title+'：'+al.body,9000)
}
document.querySelectorAll('nav button').forEach((b,i)=>b.onclick=()=>{
 document.querySelectorAll('nav button').forEach(e=>e.classList.toggle('on',b===e))
 document.querySelectorAll('section').forEach((e,j)=>e.hidden=i!==j);plot()
})
function rate(v){return v>=1e6?(v/1e6).toFixed(2)+' Mbps':v>=1000?(v/1000).toFixed(1)+' kbps':Math.round(v)+' bps'}
function plot(){
 const c=$('plot'),w=c.clientWidth,h=c.clientHeight
 if(!w)return
 const g=c.getContext('2d');c.width=w*2;c.height=h*2;g.scale(2,2)
 const rows=H.map(x=>[0,1].map(k=>$('scope').value==='one'?x.rates[sel-1][k]:x.rates.reduce((n,p)=>n+p[k],0)))
 const max=Math.max(100,...rows.flat())*1.15
 g.font='11px Segoe UI';g.fillStyle='#6a7b90';g.strokeStyle='#e2eaf1'
 for(let i=0;i<=4;i++){let y=12+i*37;g.fillText(rate(max*(1-i/4)),0,y+4);g.beginPath();g.moveTo(81,y);g.lineTo(w,y);g.stroke()}
 for(let k=0;k<2;k++){
 $(!k?'rx':'tx').textContent=rows.length&&!offline?rate(rows.at(-1)[k]):'—'
 if(!rows.length)continue
 g.beginPath();g.lineWidth=2;g.strokeStyle=k?'#4274ed':'#079d86'
 rows.forEach((r,i)=>{let x=w-5-(rows.length-1-i)*(w-88)/Math.max(9,rows.length-1),y=160-r[k]*148/max;g.lineTo(x,y);if(i===rows.length-1){g.stroke();g.beginPath();g.arc(x,y,3,0,7);g.fillStyle=g.strokeStyle;g.fill()}})
 }
 if(H.length){g.fillStyle='#62748a';g.fillText(clock(H[0].time),Math.max(82,w-5-(H.length-1)*(w-88)/Math.max(9,H.length-1)-45),183);if(H.length>3)g.fillText(clock(H.at(-1).time),w-49,183)}
 $('caption').textContent=H.length?'直近 '+H.length+' 回の平均転送速度（最大60回）':'2回目の計測から表示します'
}
function render(force=false){
 if(!S)return
 let p=S.ports[sel-1],n=S.ports.filter(x=>x.status==='connected').length,o=S.ports.filter(x=>x.status.includes('disabled')).length
 $('legend').innerHTML='<span><i class="dot up"></i>接続 '+n+'</span><span><i class="dot"></i>未接続ほか '+(24-n-o)+'</span><span><i class="dot off"></i>停止 '+o+'</span>'
 $('rack').innerHTML=S.ports.map(x=>'<button class="port '+x.status+(sel===x.id?' chosen':'')+'" data-id="'+x.id+'" title="'+esc(x.desc||'')+'" aria-label="ポート '+x.id+' '+(lab[x.status]||x.status)+'">'+String(x.id).padStart(2,'0')+'<i class="jack"></i></button>').join('')
 $('port').textContent='ポート '+sel+'　Gi1/0/'+sel+(p.desc?' · '+p.desc:'')
 $('detail').innerHTML=[['状態',lab[p.status]||p.status],['ラベル',p.desc||'（未設定）'],['リンク速度',p.status==='connected'?p.speed.replace('a-','')+' Mbps':'—'],['VLAN',p.vlan],['受信 / 送信 累計',(p.rx/1e6).toFixed(2)+' / '+(p.tx/1e6).toFixed(2)+' MB']].map(([k,v])=>'<div class="kv">'+k+'<b>'+esc(v)+'</b></div>').join('')
 if(force||document.activeElement!==$('portDesc'))$('portDesc').value=p.desc||''
 let opts=S.vlans.map(v=>'<option value="'+v.id+'">VLAN '+v.id+' · '+esc(v.name)+'</option>').join('')
 if(force||$('assign').dataset.opts!==opts){$('assign').innerHTML=opts;$('assign').dataset.opts=opts;$('assign').value=p.vlan}
 $('power').textContent=p.status==='disabled'?'ポートを有効化':'ポートを無効化'
 $('power').className=p.status==='disabled'?'primary':'danger'
 $('power').disabled=p.status==='err-disabled'
 $('vtp').textContent='現在のVTPモード　'+S.vtp
 $('vlist').innerHTML=S.vlans.map(v=>'<tr><td>'+v.id+'</td><td>'+esc(v.name)+'</td><td>'+S.ports.filter(p=>+p.vlan===v.id).map(p=>p.id).join(', ')+'</td><td>'+(v.id===1?'標準':'<button class="danger" data-id="'+v.id+'">削除</button>')+'</td></tr>').join('')
 plot()
}
$('rack').onclick=e=>{let b=e.target.closest('button');if(b){sel=+b.dataset.id;render(true)}}
$('scope').onchange=plot;window.onresize=plot

function applyTheme(dark){
 document.body.classList.toggle('dark',dark)
 $('themeToggle').textContent=dark?'☀ ライト':'🌙 ダーク'
 try{localStorage.setItem('sd_dark',dark?'1':'0')}catch{}
}
$('themeToggle').onclick=()=>applyTheme(!document.body.classList.contains('dark'))
try{applyTheme(localStorage.getItem('sd_dark')==='1')}catch{}

async function loadComPorts(){
 try{
  const r=await api({kind:'ports'})
  const list=r.ports||[]
  if(r.current&&!r.current.startsWith('SSH:')&&!list.some(p=>p.path===r.current))list.unshift({path:r.current,name:r.current})
  $('comSelect').innerHTML=list.map(p=>'<option value="'+esc(p.path)+'">'+esc(p.path)+' · '+esc(p.name.slice(0,28))+'</option>').join('')
  if(r.transport?.comPort)$('comSelect').value=r.transport.comPort
  if($('backupKeep')&&r.settings?.backupKeep!==undefined)$('backupKeep').value=r.settings.backupKeep
  if($('trMode')&&r.transport){$('trMode').value=r.transport.mode||'serial';$('sshHost').value=r.transport.sshHost||'';$('sshUser').value=r.transport.sshUser||'admin'}
  $('subTitle').textContent='WS-C3750G-24T-E　 /　 '+(r.current?.startsWith('SSH:')?r.current:'USB コンソール　'+r.current)
 }catch{}
}
$('saveKeep').onclick=async()=>{
 try{
  const r=await api({kind:'backupSettings',keep:+($('backupKeep').value||0)})
  toast('自動バックアップ保持数を '+(r.backupKeep||'無制限')+' に設定しました')
  refresh()
 }catch(e){toast(e.message,10000)}
}
$('exportAll').onclick=()=>act({kind:'exportAllBackups'})
$('comRefresh').onclick=()=>loadComPorts()
$('comSelect').onchange=async()=>{
 try{
  const r=await api({kind:'setcom',port:$('comSelect').value})
  $('subTitle').textContent='WS-C3750G-24T-E　 /　 USB コンソール　'+r.current
  toast('接続先を '+r.current+' に切り替えました')
 }catch(e){toast(e.message,10000)}
}

function updateDiffSelectors(files){
 const keyStr=files.join(',')
 if(keyStr===lastFilesKey)return
 lastFilesKey=keyStr
 const opts=files.map(id=>'<option value="'+id+'">'+stamp(id)+'</option>').join('')
 $('diffLeft').innerHTML=opts||'<option value="">バックアップなし</option>'
 $('diffRight').innerHTML='<option value="current">現在の設定（実機）</option>'+opts
 if(files.length>=2){$('diffLeft').value=files[1];$('diffRight').value=files[0]}
}
$('runDiff').onclick=async()=>{
 if(!$('diffLeft').value)return toast('比較元のバックアップがありません')
 try{
  toast('設定差分を計算中…',10000)
  const r=await api({kind:'diff',left:$('diffLeft').value,right:$('diffRight').value})
  $('msg').hidden=true
  $('diffStat').textContent='追加 +'+r.added+' 行 / 削除 -'+r.removed+' 行'
  $('diffOut').hidden=false
  $('diffOut').innerHTML=r.lines.map(l=>'<span class="'+l.type+'">'+(l.type==='add'?'+ ':l.type==='del'?'- ':'  ')+esc(l.text)+'</span>').join('')
 }catch(e){toast(e.message,12000)}
}

async function refresh(){
 if(stopped)return
 try{
  const r=await api();S=r.state;H=r.history;offline=!S||!!r.err||Date.now()-S.time>45000
  const com=r.comPort||S?.comPort||'COM4'
  $('live').className='tag '+(offline?'':'ok');$('live').textContent=offline?'● 取得待ち':'● 接続中'
  $('alert').hidden=!offline;$('alert').textContent=r.err||'実機からデータを取得しています。'
  if(Array.isArray(r.alerts))r.alerts.forEach(notifyDesktop)
  if(S&&$('foot').dataset.t!==String(S.time)){$('foot').dataset.t=S.time;$('foot').textContent='最終取得 '+stamp(S.time)+'　・　自動更新　・　'+com+' / 9600 bps';$('subTitle').textContent='WS-C3750G-24T-E　 /　 USB コンソール　'+com;render()}
  $('files').innerHTML=r.files.map(id=>'<div class="row kv"><b>'+stamp(id)+'</b><div><button data-export="'+id+'">設定全文</button> <button data-restore="'+id+'">復元</button></div></div>').join('')||'<p>保存した設定はありません。</p>'
  updateDiffSelectors(r.files)
 }catch{offline=true;$('alert').hidden=false;$('alert').textContent='サーバーと通信できません。起動ファイルを実行し、再読み込みしてください。';$('live').textContent='オフライン'}
 if(offline)plot()
}
async function act(a){
 if(working)return
 if(offline&&!['export','exportAllBackups','backupSettings','ports','setcom','setTransport','profiles','subnet','devices','metrics','diff','wol','schedules'].includes(a.kind))return toast('実機との接続をお待ちください')
 working=true;toast('処理中です。ケーブルを抜かずにお待ちください…',180000)
 try{
  const r=await api(a)
  if(r.text){let link=document.createElement('a');link.href=URL.createObjectURL(new Blob([r.text]));link.download=r.filename||('running-'+a.id+'.txt');link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000);toast((r.filename||'設定全文')+' を出力しました')}
  else if(r.lines){
   plan=r.id;$('msg').hidden=true;$('title').textContent='変更内容の確認'
   $('explain').textContent='実行前に自動バックアップします。'+(a.kind==='persist'?'現在の設定全体を起動設定に上書きします。':'ポートの停止やVLAN/ACL変更で通信が切れることがあります。内容を確認して実行してください。')
   $('commands').textContent=r.lines.join('\n');$('modal').showModal()
  }else{await refresh();render(true);toast(a.kind==='backup'?'設定をPCに保存しました':a.persist?'起動設定を保存しました':'変更を反映しました。必要に応じて起動設定を保存してください。')}
 }catch(e){toast(e.message,15000)}finally{working=false}
}
$('confirm').onclick=()=>{$('modal').close();act({kind:'execute',id:plan,persist:$('commands').textContent==='write memory'})}
$('cancel').onclick=()=>$('modal').close()
$('backup').onclick=()=>act({kind:'backup'})
$('persist').onclick=()=>act({kind:'persist'})
$('power').onclick=()=>act({kind:'toggle',id:sel,off:S?.ports[sel-1].status!=='disabled'})
$('change').onclick=()=>act({kind:'assign',id:sel,vlan:+$('assign').value})
$('saveDesc').onclick=()=>act({kind:'portdesc',id:sel,desc:$('portDesc').value.trim()})
$('form').onsubmit=e=>{e.preventDefault();act({kind:'vlan',id:+$('vid').value,name:$('name').value})}
$('setmode').onclick=()=>act({kind:'vtp',mode:$('mode').value})
$('vlist').onclick=e=>{if(e.target.dataset.id)act({kind:'remove',id:+e.target.dataset.id})}
$('files').onclick=e=>{let a=e.target.dataset;if(a.export)act({kind:'export',id:a.export});if(a.restore)act({kind:'restore',id:a.restore})}
$('exit').onclick=async()=>{if(!working&&confirm('監視を終了してCOMポートを解放しますか？')){stopped=true;try{await api({kind:'exit'});document.body.textContent='終了しました。このタブを閉じてください。'}catch{stopped=false;toast('終了できませんでした')}}}
loadComPorts();refresh();setInterval(refresh,1800)
