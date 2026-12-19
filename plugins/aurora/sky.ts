// Procedural sky. Cut the frame loop when hidden or when motion is reduced.
export function mountSky(canvas: HTMLCanvasElement, state:()=>[boolean,boolean], quiet:()=>boolean) {
  const ctx=canvas.getContext('2d')
  if(!ctx) return ()=>{}
  const c=ctx
  let seed=72575
  const rnd=()=> (seed=Math.imul(seed,16807)>>>0) / 4294967296
  const stars=Array.from({length:154},()=>[rnd(),rnd()*.66,rnd(),rnd()*6])
  const gradient=(x:number,y:number,r:number,color:string)=>{
    const g=c.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,color);g.addColorStop(1,color.slice(0,7)+'00')
    c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r)
  }
  let frame=0, last=0, visible=false, strength=0
  const tau=Math.PI*2
  function draw(now:number){
    const [me,other]=state(), reduce=quiet()
    const t=reduce ? 2 : now*.00043
    const desired=me&&other?1:(me||other) ? .21 : 0
    strength=reduce?desired:strength+(desired-strength)*.12
    c.clearRect(0,0,480,330)
    c.globalCompositeOperation='source-over'
    const g=c.createLinearGradient(0,0,0,265)
    g.addColorStop(0,'#090e2b');g.addColorStop(.67,'#264178');g.addColorStop(1,'#ef92aa')
    c.fillStyle=g;c.fillRect(0,0,480,330)
    gradient(380,110,210,'#6459da72')
    c.globalCompositeOperation='lighter'
    if(strength>.003){
      for(let l=0;l<3;l++){
        for(let x=-4;x<=482;x+=2){
          const u=x/480
          const y=95+Math.sin(u*7+t+l*.7)*28+Math.cos(u*14-t)*14+Math.sin(4*u+3*t)*6+15*l
          const v=.5+.5*Math.cos(t+14*u+l*2)
          const len=58+59*v+9*Math.sin(x*1.4+t)
          const band=c.createLinearGradient(0,y-len,0,y+12)
          const rgb=['89,218,255','65,255,169','248,107,218'][l]
          const a=strength*(.15+.22*v+.055*Math.cos(x*.66))*Math.pow(Math.sin(tau*.5*Math.min(1,Math.max(0,u))),.46)
          band.addColorStop(0,'rgba('+rgb+',0)')
          band.addColorStop(.82,'rgba('+rgb+','+a+')')
          band.addColorStop(.93,'rgba('+rgb+','+a*.62+')')
          band.addColorStop(1,'rgba('+rgb+',0)')
          c.fillStyle=band;c.fillRect(x,y-len,2.1,len+12)
        }
      }
    }
    for(const [x,y,r,p] of stars){
      c.globalAlpha=.35+.24*Math.cos(p+t*4)+.28*r
      c.fillStyle='#e7eeff';c.beginPath();c.arc(480*x,330*y,.28+r*.84,0,tau);c.fill()
    }
    c.globalAlpha=1
    for(const [i,lit] of [me,other].entries()){
      const x=i?291:183,y=i?77:108
      const k=lit?1+.1*Math.sin(t*4):.38
      gradient(x,y,k*40,lit?(i?'#ff83bcba':'#8ae5ffba'):'#869acd53')
      c.save();c.translate(x,y);c.scale(k,k)
      c.fillStyle=lit?'#fff9ec':'#9cb6f5'
      c.beginPath();c.moveTo(0,-14)
      for(let j=0;j<4;j++){c.quadraticCurveTo(1,-1,14,0);c.rotate(tau/4)}
      c.fill();c.restore()
    }
    c.globalCompositeOperation='source-over'
    for(let layer=0;layer<3;layer++){
      c.beginPath();c.moveTo(0,330)
      for(let x=0;x<=480;x+=2)c.lineTo(x,174+layer*24+Math.cos(5+x*.026+layer)*18+Math.sin(x*.084+layer)*5+Math.sin(x*.87)*1.8-18*Math.cos(x*.014+layer*2))
      c.lineTo(480,330);c.fillStyle=['#67547e','#25295a','#0b1837'][layer];c.fill()
    }
  }
  function run(now:number){
    frame=0
    if(document.hidden||!visible)return
    if(now-last>40){draw(now);last=now}
    if(!quiet())frame=requestAnimationFrame(run)
  }
  function redraw(){
    cancelAnimationFrame(frame);frame=0
    if(!visible||document.hidden)return
    draw(performance.now())
    if(!quiet())frame=requestAnimationFrame(run)
  }
  canvas.width=960; canvas.height=660;c.scale(2,2)
  const observer=new IntersectionObserver(entries=>{visible=!!entries[0]?.isIntersecting;redraw()})
  observer.observe(canvas)
  const mutation=new MutationObserver(redraw)
  if(canvas.parentElement)mutation.observe(canvas.parentElement,{attributes:true,attributeFilter:['data-phase','data-lights']})
  const site=canvas.closest('.site')
  if(site)mutation.observe(site,{attributes:true,attributeFilter:['data-motion']})
  document.addEventListener('visibilitychange',redraw)
  return ()=>{observer.disconnect();mutation.disconnect();cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',redraw)}
}
