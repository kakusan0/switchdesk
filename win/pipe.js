let closing=false,active=0
const pause=ms=>new Promise(r=>setTimeout(r,ms))
async function dispatch(a){
 if(!a){poll();const outAlerts=alerts.splice(0);return {state,history,busy,err,notice,files:list(),comPort:d.getPort(),alerts:outAlerts}}
 if(a.kind==='export')return {text:JSON.parse(fs.readFileSync(file(a.id))).config}
 while(busy==='poll')await pause(120)
 check(!closing,'終了処理中です')
 return await job(a)||{}
}
async function stop(){
 if(closing)return
 closing=true
 while(busy||active)await pause(150)
 try{await d.release()}finally{process.exit(0)}
}
const rl=require('readline').createInterface({input:process.stdin})
rl.on('close',stop)
rl.on('line',async line=>{
 if(line==='stop')return stop()
 if(closing)return
 active++
 let id
 try{
  const msg=JSON.parse(line);id=msg.id
  const value=await dispatch(msg.action)
  process.stdout.write(JSON.stringify({id,value})+'\n')
 }catch(e){process.stdout.write(JSON.stringify({id,error:e.message})+'\n')}
 finally{active--}
})
