const status=document.getElementById('vibration-status'),switchStatus=document.getElementById('switch-status');
const supported=typeof navigator.vibrate==='function';
status.textContent=supported?'浏览器提供震动 API。点一下测试，实际触感请你判断。':'这个浏览器没有震动 API。可以试试上面的原生开关。';
document.querySelectorAll('[data-pattern]').forEach(button=>{button.disabled=!supported;button.addEventListener('click',()=>{const pattern=button.dataset.pattern.split(',').map(Number);try{const accepted=navigator.vibrate(pattern);status.textContent=accepted?'已提交震动请求；是否真的有触感，请以手机为准。':'浏览器没有接受这次震动请求。';}catch{status.textContent='这个设备暂时不能执行震动请求。';}});});
document.getElementById('stop').disabled=!supported;
document.getElementById('stop').addEventListener('click',()=>{try{navigator.vibrate?.(0);}catch{}status.textContent='已请求停止震动。';});
document.getElementById('native-switch').addEventListener('change',event=>{switchStatus.textContent=event.target.checked?'灯亮了。刚刚有感觉到轻轻一下吗？':'灯关好了。刚刚有感觉到轻轻一下吗？';});
document.addEventListener('visibilitychange',()=>{if(document.hidden)try{navigator.vibrate?.(0);}catch{}});
