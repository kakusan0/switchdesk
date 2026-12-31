const fs=require('fs'),path=require('path')
const srcDir=path.resolve(__dirname,'../src/switchdesk')
const appDir=path.resolve(__dirname,'app')
const read=f=>fs.readFileSync(path.join(srcDir,f),'utf8')
const write=(f,s)=>fs.writeFileSync(path.join(appDir,f),s)

let s=read('server.cjs').split('if(require.main===module)')[0]
s=s.replace("const http=require('http'),","const ").replace(/const token=.*\n/,'')
write('desktop.cjs',s+fs.readFileSync(path.join(__dirname,'pipe.js'),'utf8'))
write('device.cjs',read('device.cjs')+'\nmodule.exports.release=async()=>{if(port?.isOpen){try{if(ready){await cmd("terminal length 24");await cmd("disable")}}finally{if(port.isOpen)await new Promise(ok=>port.close(ok))}}}\n')
write('l3.cjs',read('l3.cjs'))
write('features.cjs',read('features.cjs'))
write('extras.cjs',read('extras.cjs'))

let u=read('ui.js').replace(/async function api\(a\)[\s\S]*?function toast/,fs.readFileSync(path.join(__dirname,'bridge.js'),'utf8')+'\nfunction toast')
  .replace(/^\$\('exit'\).*$/m,"$('exit').onclick=()=>window.chrome.webview.postMessage('close')")
  .replace('サーバーと通信できません。起動ファイルを実行し、再読み込みしてください。','通信処理が停止しました。アプリを再起動してください。')

let h=read('index.html')
  .replace(/<script nonce=[\s\S]*$/,'')
  .replace('<title>', '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-appUI\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>')
  .replace('<button id="exit">','<button id="folder">保存先を開く</button><button id="exit">')
  .replace('</style>','.bar .right{margin-left:auto}body{user-select:none}pre,td,input{user-select:text}button:focus-visible{outline:3px solid #1fbcac}::-webkit-scrollbar{width:9px}::-webkit-scrollbar-thumb{background:#b5c6d4;border-radius:8px}</style>')

write('panel.html',h+'<script nonce="appUI">'+u+'\n'+read('network.js')+'\n'+read('advanced.js')+'\n'+read('extras.js')+'\n</script></html>')

const js=fs.readFileSync(path.join(appDir,'desktop.cjs'),'utf8')
  .replace(/(?:const|let) root=path\.join[^\n]+\nfs\.mkdirSync[^\n]+/,()=>fs.readFileSync(path.join(__dirname,'bind.js'),'utf8'))
write('desktop.cjs',js)
