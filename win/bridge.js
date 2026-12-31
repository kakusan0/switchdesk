let seq=0
const pending=new Map()
window.chrome.webview.addEventListener('message',({data})=>{
 const cb=pending.get(data.id)
 if(!cb)return
 pending.delete(data.id)
 if(data.error)cb.reject(Error(data.error));else cb.resolve(data.value)
})
$('folder').onclick=()=>window.chrome.webview.postMessage('folder')
function api(action){
 return new Promise((resolve,reject)=>{
 const id=++seq
 pending.set(id,{resolve,reject})
 window.chrome.webview.postMessage(JSON.stringify({id,action:action||null}))
 })
}
