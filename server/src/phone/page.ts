/** The page the phone opens. Self-contained: no external scripts. */
export const PHONE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Share this phone’s location</title>
<style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#f4f7fd;color:#0b1b3f;padding:24px}
h1{font-size:22px;margin:0 0 8px}
input,button{box-sizing:border-box;width:100%;font:inherit;border-radius:12px;padding:14px;margin-top:12px}
input{border:1px solid #dce4f5;background:#fff}
button{border:0;background:#0b3fa8;color:#fff;font-weight:700}
button.on{background:#c8423b}
#status{margin-top:20px;font-weight:700}#detail{color:#5b6b8c;white-space:pre-line}
</style></head><body>
<h1>Share this phone’s location</h1>
<p>Your position is sent to your own computer only. Keep this page open with the screen on.</p>
<input id="name" maxlength="30" placeholder="Name for this phone">
<button id="go">Start sharing</button>
<div id="status">Not sharing</div><div id="detail"></div>
<script>
var $=function(i){return document.getElementById(i)};
var key=new URLSearchParams(location.search).get("key")||"";
var id,watch=null,timer=null,last=null,lock=null;
try{id=localStorage.getItem("pw-phone-id");$("name").value=localStorage.getItem("pw-phone-name")||""}catch(e){}
if(!id){id=Math.random().toString(36).slice(2,10);try{localStorage.setItem("pw-phone-id",id)}catch(e){}}
function say(s,d){$("status").textContent=s;$("detail").textContent=d||""}
function post(path,body){return fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})}
function send(){
  if(!last)return;
  var name=$("name").value.trim()||"My phone";
  try{localStorage.setItem("pw-phone-name",name)}catch(e){}
  post("/location",{key:key,id:id,name:name,fix:last}).then(function(r){
    if(r.status===403){stop();say("This link is old","Scan the code on your computer again.");return}
    if(!r.ok)throw 0;
    say("Sharing","Accuracy about "+Math.round(last.accuracy)+" m\\nLast sent "+new Date().toLocaleTimeString());
  }).catch(function(){say("Can’t reach your computer","Check that both are on the same network. Retrying.")});
}
function wake(){if(navigator.wakeLock)navigator.wakeLock.request("screen").then(function(l){lock=l}).catch(function(){})}
function start(){
  if(!navigator.geolocation||!window.isSecureContext){say("Location is blocked","Open the https:// link shown on your computer.");return}
  say("Finding your position…","Allow location when the phone asks.");
  watch=navigator.geolocation.watchPosition(function(p){
    var c=p.coords;last={lat:c.latitude,lon:c.longitude,accuracy:c.accuracy,speed:c.speed,ts:p.timestamp};send();
  },function(e){
    if(e.code===1){stop();say("Location permission was refused","Allow location for this site in your browser settings, then try again.")}
    else say("No position yet","Turn on GPS and move near a window or outside.");
  },{enableHighAccuracy:true,maximumAge:0,timeout:20000});
  timer=setInterval(send,5000);wake();
  $("go").textContent="Stop sharing";$("go").className="on";
}
function stop(){
  if(watch!==null)navigator.geolocation.clearWatch(watch);
  clearInterval(timer);watch=null;last=null;if(lock)lock.release().catch(function(){});
  post("/stop",{key:key,id:id}).catch(function(){});
  $("go").textContent="Start sharing";$("go").className="";say("Not sharing");
}
$("go").onclick=function(){watch===null?start():stop()};
document.addEventListener("visibilitychange",function(){if(!document.hidden&&watch!==null)wake()});
</script></body></html>`;
