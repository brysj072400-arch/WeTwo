// A stage in 800 × 470 design coordinates. Paint the landscape once; animate
// only points of light on a separate transparent canvas.
export type Pen = CanvasRenderingContext2D
export function randomSequence(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
export function glow(c: Pen, x: number, y: number, r: number, color: string, power = 1) {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, color.slice(0, 7) + '00')
  c.globalAlpha = power
  c.fillStyle = g
  c.fillRect(x-r, y-r, 2*r, 2*r)
  c.globalAlpha = 1
}
export function star(c: Pen, x: number, y: number, r: number, color: string) {
  c.fillStyle = color
  c.beginPath()
  c.moveTo(x, y - r * 1.45)
  c.quadraticCurveTo(x + r*.08, y - r*.1, x+r, y)
  c.quadraticCurveTo(x+r*.08, y+r*.1, x, y+r*1.45)
  c.quadraticCurveTo(x-r*.08, y+r*.1, x-r, y)
  c.quadraticCurveTo(x-r*.08, y-r*.1, x, y-r*1.45)
  c.fill()
}

export function drawShore(c: Pen, seed: number) {
  const rnd = randomSequence(seed)
  const sin = Math.sin
  const path = (d: string, fill: string, outline?: string, width = 1) => {
    const v = new Path2D(d)
    c.fillStyle = fill
    c.fill(v)
    if (outline) { c.strokeStyle = outline; c.lineWidth = width; c.stroke(v) }
  }
  const oval = (x: number, y: number, rx: number, ry: number, color: string, angle = 0) => {
    c.fillStyle = color
    c.beginPath()
    c.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2)
    c.fill()
  }
  function wash(y: number, end: number, stops: [number,string][]) {
    const g = c.createLinearGradient(0,y,0,end)
    for (const [pos,color] of stops) g.addColorStop(pos,color)
    c.fillStyle = g
    c.fillRect(0, y, 800, end-y)
  }
  wash(0, 310, [[0,'#080e32'],[.25,'#19245d'],[.54,'#45488a'],[.72,'#966ab1'],[.89,'#ed939c'],[1,'#ffcf9b']])
  glow(c,610,301,241,'#ffb877',.72)
  glow(c,381,124,153,'#4f7bcc',.36)
  // The Milky Way follows the same gentle arc on each visit.
  c.globalCompositeOperation = 'screen'
  for (let i=0;i<360;i++) {
    const t=rnd(), x=127+570*t, y=195-210*t+28*sin(t*4)
    const v=rnd()+rnd()+rnd()-1.5
    glow(c,x,y+v*48,6+42*rnd(),i%3 ? '#6962cd' : '#ce91e4',.02+rnd()*.04)
  }
  for (let i=0;i<2000;i++) {
    const x=rnd()*800
    const y=i<1200 ? 240-(x-22)*.41+32*sin(x/142)+(rnd()+rnd()+rnd()-1.5)*60 : rnd()*262
    if (y<0 || y>270) continue
    const r=.14+.79*rnd()**4
    c.globalAlpha=(.17+.8*rnd())*(1-y/320)
    oval(x,y,r,r,i%5?'#fcf3ff':'#92cfff')
  }
  c.globalAlpha=1
  for (const [x,y,r] of [[48,150,3],[258,74,3],[429,117,4],[547,37,2],[691,131,4],[324,207,3],[127,44,2],[760,44,3],[369,52,3],[472,175,2]]) {
    glow(c,x,y,r*4,'#a3c8ff',.44)
    star(c,x,y,r,'#fff9ea')
  }
  c.globalCompositeOperation = 'source-over'
  // A disc of light, mineral texture, fine halo and tiny dust motes.
  const mx = 600, my = 122
  glow(c,mx,my,115,'#ffd5c0',.27)
  glow(c,mx,my,61,'#ffe3ac',.48)
  c.save()
  c.beginPath()
  c.arc(mx,my,34,0,Math.PI*2)
  c.clip()
  const moon = c.createLinearGradient(mx,my-34,mx+12,my+35)
  moon.addColorStop(0,'#fffef1')
  moon.addColorStop(1,'#ffcfaa')
  c.fillStyle=moon
  c.fillRect(mx-34,my-34,68,68)
  for(let i=0;i<64;i++) {
    const x=mx+(rnd()-.5)*70, y=my+(rnd()-.5)*70
    oval(x,y,rnd()*7+1,rnd()*5+1,i%2?'#ee936316':'#fffbe422',-.38)
  }
  c.restore()
  for (const r of [42, 67]) {
    c.strokeStyle='#ffe7da35'; c.lineWidth=.7
    c.beginPath();c.arc(mx,my,r,-.87,Math.PI*1.24);c.stroke()
  }
  star(c,635,99,4.5,'#fff4b9')
  star(c,547,163,3,'#fffef2')
  // Long broken clouds with a bright lower rim.
  for (const [x,y,w,h] of [[804,148,178,26],[830,203,340,19],[596,239,149,6],[440,209,96,5],[105,185,309,27],[353,252,155,8],[16,125,100,17]]) {
    for(let i=0;i<96;i++){
      const t=rnd(), k=(1-t)**.65
      const xp=x-t*w, yp=y+33*t+(rnd()-.45)*h*k+sin(10*t)*2
      const shade=i<23?'#ffc4b05e':y<200?'#61518c54':'#cb7d9e44'
      oval(xp,yp+(i<23?h*k*.44:0),4+rnd()*w*.24,k*(1+rnd()*h*.32),shade,-.065)
    }
  }
  const horizon=301
  wash(horizon,470,[[0,'#f7a594'],[.1,'#ae77a2'],[.38,'#56528e'],[.7,'#2a3567'],[1,'#0b1433']])
  function coast(opacity:string, offset:number, distance:number, height:number) {
    c.fillStyle=opacity
    c.beginPath()
    c.moveTo(0,horizon+distance)
    for (let x=0;x<=800;x+=2) {
      const dx=Math.min(1,Math.abs(x-580)/276)
      const y=horizon+distance-(.58+sin(x*.019+offset)*.17+sin(x*.047+offset)*.09+.07*rnd())*height*dx**1.2
      c.lineTo(x,y)
    }
    c.lineTo(800,horizon+distance)
    c.fill()
  }
  coast('#9d688d',1,-1,95)
  coast('#764e7b',5,2,78)
  coast('#483f74',2,8,66)
  coast('#2b305d',6,14,48)
  for (let i=0;i<1800;i++) {
    const t=rnd(), y=302+168*t, x=rnd()*800
    const lit=Math.abs(x-600)<(rnd()+.06)*(15+t*140)
    const len=(1+14*rnd())*(.5+2.2*t)
    c.globalAlpha=(.14+rnd()*.51)*(lit?1:.56)
    oval(x,y,len,.23+t*rnd()*1.15,lit ? '#ffd994':i%2?'#272e70':'#df9ccf',.022*sin(x*.04+y*.06))
  }
  c.globalAlpha=1
  for (let i=0;i<143;i++){
    const t=rnd(), y=302+t*120, x=600+(rnd()+rnd()-1)*(.3+1.2*t)*87
    oval(x,y,(.5+5*rnd())*(1+t),.4+t*.9,'#fff2bca8')
  }
  // Faraway lamps and their reflections.
  for(let i=0;i<104;i++) {
    const x=i<80?80+rnd()*382:735+rnd()*70
    const y=303-rnd()*5+sin(.08*x)*3
    const size=.4+rnd()*1.2
    if(i%3===0)glow(c,x,y,size*5,'#ff9665',.64)
    oval(x,y,size,size*.77,i%2?'#ffefb2':'#ffab71')
    for(let j=0;j<4;j++)oval(x+rnd()*6-3,316+rnd()*22,rnd()*3,.55,'#ffd38f68')
  }
  // Headland and revolving light.
  path('M288 313 Q312 305 332 307 L342 303 361 302 372 295 403 293 426 300 432 304 459 306 478 313Z','#25284b')
  path('M382 299 L388 250 400 250 405 298Z','#272949')
  path('M396 251 L400 250 405 294 398 294Z','#e7a994')
  path('M386 266 H401 L402 274 H385Z','#80476f')
  path('M384 252 H404 V249 H384ZM385 240 L394 233 403 240Z','#1a1b3a')
  path('M387 241 H401 V249 H387Z','#ffd587')
  path('M357 298 L364 286 380 286 386 296Z','#393257')
  path('M357 290 L364 283 379 283 386 290Z','#28233f')
  path('M371 292 h4 v3 h-4Z','#ffd086')
  glow(c,395,245,22,'#ffca75',.9)
  oval(395,245,4.4,3.7,'#fffacb')
  for(const [x,y,s] of [[478,237,.95],[494,227,.62],[515,233,.48],[472,217,.42]]) {
    c.save();c.translate(x,y);c.scale(s,s)
    path('M-10 -4 Q-4 -5 0 0 Q4 -7 13 -6 Q5 -4 0 3 Q-4 -2 -10 -4','#343258')
    c.restore()
  }
  paintCliff(c,rnd,path,oval)
}
type Shape = (d:string, fill:string, outline?:string, width?:number) => void
type Oval = (x:number,y:number,rx:number,ry:number,color:string,angle?:number) => void

function paintCliff(c:Pen,rnd:()=>number,path:Shape,oval:Oval) {
  // Flowering grass and an uneven basalt ledge above the water.
  path('M0 458 Q47 451 100 449L182 456 276 470H0ZM302 470L401 434 446 417 469 417 488 403 530 399 Q557 381 591 380L624 375 677 381 703 363Q739 368 800 320V470Z','#161d43')
  const base = (x:number) => x<560 ? 457-(x-368)*.36 : 390-(x-560)*.13+Math.sin(x*.049)*4-Math.max(0,x-711)*.29
  function field(foreground:boolean) {
    for(let i=0;i<(foreground?780:500);i++){
      const x=rnd()*500+318, y=base(x)+(foreground?10+98*rnd():rnd()*16)
      if(y>495) continue
      const tall=foreground||x<535||x>695
      const h=4+rnd()**2*(tall?46:10), a=.3+rnd()*.33
      const dark=foreground?'#0e1734':'#20274b'
      c.strokeStyle=i%4===0?'#78547d':i%5===0?'#48517c':dark
      c.lineWidth=(foreground?1.8:1)*(.4+rnd())
      c.beginPath()
      c.moveTo(x,y);c.quadraticCurveTo(x-h*.08,y-h*.57,x-h*a,y-h);c.stroke()
      if(i%6===0 && tall){
        const px=x-h*a, py=y-h
        const s=(foreground ? 2.2:1.2)*(.45+rnd()*1.25)
        const color=['#ff9c9d','#f8aabb','#ac79ad','#ffdda8','#9663b2'][Math.floor(rnd()*5)]
        for(let n=0;n<5;n++){
          const t=n*Math.PI*.4
          oval(px+Math.cos(t)*s,py+Math.sin(t)*s,s,s*.67,color,t)
        }
        oval(px,py,s*.53,s*.5,'#ffe79f')
      }
    }
  }
  field(false)
  // Two people facing the horizon. Warm edge light picks up the hair and shoulders.
  c.save()
  c.translate(613,374)
  c.scale(1.11,1.11)
  path('M-6 17 Q-38 22 -50 11 Q-50 -5 -42 -19 L-37 -54 Q-34 -68 -20 -70 C-20 -80 -22 -92 -7 -92 C7 -95 11 -83 9 -76 L7 -68 Q23 -65 24 -55 L37 -18 L24 10Z','#171931','#f7a389',1.4)
  path('M-19 -73 L-25 -77 L-23 -83 L-26 -82 Q-24 -93 -14 -94 L-16 -97 Q-9 -97 -4 -95 L-2 -97 C11 -95 15 -86 10 -76 L7 -70 L4 -61 -15 -63Z','#171832')
  path('M-35 -56 Q-46 -54 -48 -25 L-57 0 -74 5 -73 8 -46 6 -30 -33Z','#252841','#ffbf9b',1.2)
  path('M-16 -62 Q-26 -57 -33 -49 L-38 -21 -36 -56 -22 -66Z','#444066')
  path('M-20 -60 L-8 -55 10 -60 0 -53Z','#3d355b')
  path('M-26 -37 Q-16 -13 10 -10 Q-17 -8 -26 -37','#272345')
  path('M10 -55 Q28 -68 38 -55 C46 -48 38 -24 43 -12 Q60 4 87 8 L71 15 Q28 19 6 10 Q1 3 4 -11 L-1 -32Z','#df9c9f','#ffccaa',1.4)
  path('M34 -49 Q42 -43 41 -34 L53 -7 67 4 57 4 38 -11Z','#f1b29b')
  path('M8 -23 Q29 -17 39 -31 L39 -14 Q32 -9 49 9 L25 -2 30 8 7 7Z','#ad6e90')
  path('M-1 -67 Q-2 -79 10 -80 C20 -84 31 -75 32 -63 C34 -47 45 -43 40 -23 Q33 -29 31 -35 L30 -26 Q23 -30 12 -31 Q0 -40 6 -53Z','#211933','#f8ad93',.9)
  path('M24 -76 Q39 -68 34 -46 Q40 -38 47 -41 Q35 -34 32 -48 Q32 -74 24 -76','#392445')
  path('M28 -53 Q13 -67 7 -61 Q4 -55 18 -43Z','#211933')
  path('M7 -78 L12 -73 9 -69 15 -72 19 -68 18 -74 22 -78 16 -77 13 -82 13 -77Z','#ffb1ab')
  c.restore()
  path('M355 470L461 427 504 419 541 406 548 396 592 389 640 390 663 394 697 381 721 388 747 371 800 361V470Z','#0c142e')
  field(true)
  for(let i=0;i<25;i++) {
    const x=368+rnd()*430, y=322+rnd()*130
    const size=1.3*rnd()+.44
    glow(c,x,y,6*size,'#ff9874',.51)
    oval(x,y,size,size,'#ffefb4')
  }
}
