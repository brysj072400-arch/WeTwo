const sky=document.querySelector('#sky')
const message=document.querySelector('#story')
const hint=document.querySelector('#hint')
const stars=[...document.querySelectorAll('.stars button')]
for(const star of stars)star.addEventListener('click',()=>{
  const active=star.getAttribute('aria-pressed')!=='true'
  star.setAttribute('aria-pressed',String(active))
  star.setAttribute('aria-label',(active?'收回':'点亮')+star.dataset.color+'星星')
  const count=stars.filter(x=>x.getAttribute('aria-pressed')==='true').length
  sky.dataset.count=String(count)
  message.textContent=['想和你一起看极光。','第一颗星，亮了。','看，我们点亮了同一片天。'][count]
  hint.textContent=['分别点亮两颗星，看看会发生什么。','再点亮另一颗星。','再点一次，可以收回自己的星星。'][count]
})
const screenDialog=document.querySelector('#screen')
const film=screenDialog.querySelector('video')
const play=document.querySelector('#play')
play.addEventListener('click',()=>{
  if(!film.getAttribute('src')) film.src='media/teaser.mp4'
  screenDialog.showModal()
  film.play().catch(()=>{})
})
document.querySelector('#close').addEventListener('click',()=>screenDialog.close())
screenDialog.addEventListener('click',e=>{ if(e.target===screenDialog)screenDialog.close() })
screenDialog.addEventListener('close',()=>{
  film.pause()
  play.focus({preventScroll:true})
})
