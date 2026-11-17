const status=document.getElementById('vibration-status'),switchStatus=document.getElementById('switch-status');
const supported=typeof navigator.vibrate==='function';
status.textContent=supported?"这个浏览器有震动功能。点一下试试，有没有感觉你说了算。":"这个浏览器没有震动功能。试试上面的开关。";
document.querySelectorAll('[data-pattern]').forEach(button=>{button.disabled=!supported;button.addEventListener('click',()=>{const pattern=button.dataset.pattern.split(',').map(Number);try{const accepted=navigator.vibrate(pattern);status.textContent=accepted?'已提交震动请求；是否真的有触感，请以手机为准。':"浏览器不接受这次震动。";}catch{status.textContent="这个设备暂时震不了。";}});});
document.getElementById('stop').disabled=!supported;
document.getElementById('stop').addEventListener('click',()=>{try{navigator.vibrate?.(0);}catch{}status.textContent="停了。";});
document.getElementById('native-switch').addEventListener('change',event=>{switchStatus.textContent=event.target.checked?"亮了。感觉到了吗？":"关了。感觉到了吗？";});
document.addEventListener('visibilitychange',()=>{if(document.hidden)try{navigator.vibrate?.(0);}catch{}});
