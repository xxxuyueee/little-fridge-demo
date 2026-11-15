// Reveal the chosen original PNG only once it has been uploaded and loaded.
for(const image of document.querySelectorAll('[data-brand-logo]')) {
  image.addEventListener('load',()=>{image.hidden=false;const fallback=image.parentElement.querySelector('[data-brand-fallback]');if(fallback)fallback.hidden=true;},{once:true});
  image.src=image.dataset.src;
}
document.getElementById('login-form').addEventListener('submit',async event=>{
  event.preventDefault();const button=event.currentTarget.querySelector('button');button.disabled=true;
  try{const response=await fetch('/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('password').value})});const data=await response.json();if(!response.ok)throw new Error(data.error);location.replace('/');}
  catch(error){document.getElementById('login-error').textContent=error.message;}finally{button.disabled=false;}
});
