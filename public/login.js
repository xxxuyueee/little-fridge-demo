const form=document.getElementById('login-form');
const password=document.getElementById('password');
const toggle=document.getElementById('password-toggle');
const submit=form.querySelector('button[type="submit"]');
const label=document.getElementById('submit-label');
const status=document.getElementById('login-status');
const error=document.getElementById('login-error');
let submitting=false;

toggle.addEventListener('click',()=>{
  const reveal=password.type==='password';
  password.type=reveal?'text':'password';
  toggle.textContent=reveal?'隐藏':'显示';
  toggle.setAttribute('aria-label',reveal?'隐藏口令':'显示口令');
  toggle.setAttribute('aria-pressed',String(reveal));
  password.focus({preventScroll:true});
});
password.addEventListener('input',()=>{
  password.removeAttribute('aria-invalid');
  error.textContent='';
});
form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(submitting)return;
  submitting=true;submit.disabled=true;form.setAttribute('aria-busy','true');
  error.textContent='';status.textContent='正在开门，等一下。';label.textContent='正在开门…';
  password.removeAttribute('aria-invalid');
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),15000);
  try{
    const response=await fetch('/session',{
      method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({password:password.value}),signal:controller.signal
    });
    let data;
    try{data=await response.json();}catch{throw new Error('暂时没连上，等一下再开门。');}
    if(!response.ok){
      if(response.status===401)password.setAttribute('aria-invalid','true');
      throw new Error(data.error||'暂时没连上，等一下再开门。');
    }
    status.textContent='门开了，进来吧。';
    location.replace('/');
  }catch(cause){
    status.textContent='';
    error.textContent=cause.name==='AbortError'?'等得有点久，先检查网络，再试一次。':(cause.message==='Failed to fetch'?'暂时没连上，等一下再开门。':cause.message);
  }finally{
    clearTimeout(timer);submitting=false;submit.disabled=false;form.removeAttribute('aria-busy');label.textContent='开门';
  }
});
