/* A single orbit round the fork. The SVG and the canvas share all knots.
   Coordinates below are in atlas units, before the CSS viewport crop. */
window.createPortfolioTree = function createPortfolioTree(grove) {
  'use strict';
  const canvas=grove.querySelector('canvas'), ctx=canvas?.getContext('2d');
  if(!ctx || !window.Path2D)return null;
  const model=JSON.parse(grove.querySelector('#tree-model').textContent);
  const rad=Math.PI/180, tau=2*Math.PI;
  const limbs=model.limbs.map(([nodes,n,alpha,lit],i)=>{
    const offsets=new Float32Array(nodes.length*n);
    const pos=nodes.map(()=>new Float32Array(6));
    for(let j=0;j<n;j++){
      const lateral=2*j/(n-1)-1;
      for(let k=0;k<nodes.length;k++){
        offsets[j*nodes.length+k]=lateral+.24*(1-lateral*lateral)*Math.sin(k*1.52+lateral*3.1);
      }
    }
    return {nodes,n,pos,offsets,alpha,lit,root:i<8,z:0};
  });
  const point=new Float32Array(4), path=new Float32Array(4*Math.max(...limbs.map(l=>l.nodes.length)));
  // Reduce overlap where the generator put two sprays on the same tip.
  const sprays=model.sprays.filter((a,i,all)=>!i||a[0]!==all[i-1][0]||a[1]!==all[i-1][1])
    .map(data=>({data,pos:new Float32Array(4)}));
  let width,height,ratio,theme,colors,halo,last='',crop;
  // Keep the five botanical motifs as reusable vector paths. Sprays
  // rotate in local space and are culled against the visible viewport.
  const foliage=Array.from({length:5},(_,i)=>{
    const [branch,blade,buds]=Array.from(grove.querySelectorAll('#chioma'+i+' path'),el=>new Path2D(el.getAttribute('d')));
    let seed=i+793;
    const rand=()=>((seed=seed*16807%2147483647)/2147483647);
    const tips=grove.querySelector('#chioma'+i+' path:nth-child(2)').getAttribute('d');
    for(const [,sx,sy] of tips.matchAll(/M(-?\d+) (-?\d+)/g)){
      for(let j=0;j<2;j++){
        const a=rand()*tau,d=rand()*16;
        const x=+sx+Math.cos(a)*d,y=+sy+Math.sin(a)*d;
        blade.moveTo(x,y);blade.lineTo(x+3,y-3);blade.lineTo(x+1.5,y+2);blade.closePath();
      }
    }
    return {branch,blade,buds};
  });
  function texture(size,paint){
    const c=document.createElement('canvas');
    c.width=c.height=size;paint(c.getContext('2d'));return c;
  }
  function prepare(){
    const css=getComputedStyle(grove);
    colors=['wood','sap','gold','spark','sun','bark'].map(k=>css.getPropertyValue('--'+k).trim());
    halo=texture(80,g=>{
      const light=g.createRadialGradient(40,40,0,40,40,40);
      light.addColorStop(0,colors[3]);light.addColorStop(.14,colors[4]+'aa');
      light.addColorStop(.45,colors[4]+'33');light.addColorStop(1,colors[4]+'00');
      g.fillStyle=light;g.fillRect(0,0,80,80);
    });
  }
  function dimensions(){
    const w=grove.clientWidth,h=grove.clientHeight;
    if(!w||!h)return false;
    const visible=Math.min(w,grove.parentNode.clientWidth);
    const d=Math.min(devicePixelRatio||1,2,Math.sqrt(2200000/(visible*h)));
    const mode=document.documentElement.dataset.theme;
    if(width!==w||height!==h||ratio!==d||crop!==w-visible){
      width=w;height=h;ratio=d;last='';crop=w-visible;
      canvas.width=Math.round(visible*d);canvas.height=Math.round(h*d);
      canvas.style.width=visible+'px';canvas.style.left=crop+'px';
    }
    if(theme!==mode){theme=mode;last='';prepare()}
    return true;
  }
  function curve(limb,j,reverse=false){
    const {pos,offsets}=limb, n=pos.length;
    for(let k=0;k<n;k++){
      const i=reverse?n-1-k:k;
      const p=pos[i],u=offsets[j*n+i];
      path[k*2]=p[0]+u*p[4];path[k*2+1]=p[1]+u*p[5];
    }
    if(reverse)ctx.lineTo(path[0],path[1]);else ctx.moveTo(path[0],path[1]);
    for(let i=0;i<2*n-2;i+=2){
      const a=Math.max(0,i-2),c=i+2,e=Math.min(2*n-2,i+4);
      ctx.bezierCurveTo(path[i]+(path[c]-path[a])/6,path[i+1]+(path[c+1]-path[a+1])/6,
        path[c]-(path[e]-path[i])/6,path[c+1]-(path[e+1]-path[i+1])/6,path[c],path[c+1]);
    }
  }
  // Follow the same Catmull-Rom spline as a drawn filament. Build the short
  // sequence once per resting pose, without a continuous JS animation loop.
  const routes=model.conductors.map(i=>limbs[i]);
  function lightPath(limb,pose){
    const {fx,fy,dx,dy}=pose;
    const {pos,offsets,n}=limb;
    const fibre=Math.floor(n/2);
    const points=pos.map((p,k)=>{
      const u=offsets[fibre*pos.length+k];
      return [(dx+(p[0]+p[4]*u)*fx)/ratio,(dy+(p[1]+p[5]*u)*fy)/ratio];
    });
    const steps=[];
    for(let i=0;i<points.length-1;i++){
      const a=points[Math.max(0,i-1)], b=points[i], c=points[i+1], d=points[Math.min(points.length-1,i+2)];
      for(let j=0;j<10;j++){
        const t=j/10;
        const coord=k=>b[k]+.5*t*((c[k]-a[k])+t*(2*a[k]-5*b[k]+4*c[k]-d[k]+t*(3*(b[k]-c[k])+d[k]-a[k])));
        const x=coord(0),y=coord(1);
        if(x>0&&x<width-crop&&y>0&&y<height)steps.push([x,y]);
      }
    }
    return steps;
  }
  function illuminate(){
    if(!air.animate||!pose)return;
    for(const [index,limb] of routes.entries()){
      const path=lightPath(limb,pose);
      if(path.length<16)continue;
      const keys=path.map(([x,y],i)=>{
        const t=i/(path.length-1);
        return {offset:t*.26,transform:'translate3d('+x.toFixed(2)+'px,'+y.toFixed(2)+'px,0)',
          opacity:Math.min(.94,6*t,4*(1-t))};
      });
      keys.push({...keys.at(-1),offset:1,opacity:0});
      for(let i=0;i<3;i++){
        const glow=document.createElement('i');
        glow.className='sap-light'+(i?' trail':'');
        twigs.append(glow);
        glow.animate(i?keys.map(k=>({...k,opacity:k.opacity*(i===1?.65:.32)})):keys,
          {duration:17900,delay:480+index*8950+62*i,iterations:Infinity});
      }
    }
  }

  // Local response at the nearest projected tips. CSS still supplies the
  // ambient sway. The individual rotate property adds a short elastic bend.
  let tips=[],lastBrush=0;
  function brush(ev){
    if(!air.classList.contains('settled')||!ev.isPrimary||!air.animate)return;
    if(ev.type==='pointermove'&&(ev.pointerType!=='mouse'||ev.buttons))return;
    if(ev.target.closest('button,a,.intro,.listing'))return;
    const now=performance.now();
    if(ev.type==='pointermove'&&now-lastBrush<75)return;
    lastBrush=now;
    const bounds=air.getBoundingClientRect();
    const x=ev.clientX-bounds.left,y=ev.clientY-bounds.top;
    const radius=width-crop<800?95:154;
    let hits=0;
    for(const tip of tips){
      if(now-tip.time<850)continue;
      const distance=Math.hypot(x-tip.x,y-tip.y);
      if(distance>radius)continue;
      const angle=(x<tip.x?1:-1)*(3+8*(1-distance/radius));
      tip.time=now;
      tip.node.animate([{rotate:'0deg'},{rotate:angle+'deg',offset:.2},
        {rotate:(-angle*.32)+'deg',offset:.57},{rotate:'0deg'}],
        {duration:980,easing:'ease-out'});
      if(++hits===2)break;
    }
  }
  grove.parentElement.addEventListener('pointermove',brush,{passive:true});
  grove.parentElement.addEventListener('pointerdown',brush,{passive:true});
  // Only the tips and a few drifting leaves move at rest. The main canvas
  // is never repainted by the breeze. Sample actual projected knots after
  // camera movement, then leave the small transforms to the browser.
  const scene=grove.closest('.atlas'), button=scene.querySelector('.wind');
  const air=document.createElement('div');
  const twigs=document.createElement('div');
  twigs.className='twigs';
  let driftSize='';
  air.className='air';air.setAttribute('aria-hidden','true');
  grove.after(air);
  let on=true,timer=0,pose=null,inFrame=true;
  try{on=localStorage.getItem('ab-wind')!=='0'}catch{}
  const visible=()=>on&&inFrame&&!document.hidden&&scene.matches('.glide:not(.paused)')&&
    grove.classList.contains('spatial')&&!scene.querySelector('.view.expanded-list:not([inert])')&&
    !document.querySelector('dialog[open]');
  function settle(){
    clearTimeout(timer);
    if(air.classList.contains('settled')){
      air.classList.remove('settled');
    }
    if(on)timer=setTimeout(refreshAir,215);
  }
  function refreshAir(){
    if(!visible()||!pose)return;
    const {fx,fy,dx,dy,sy}=pose;
    const w=width-crop,h=height,small=w<800;
    const margin=crop?0:.49*w;
    const unit=Math.max(.56,Math.min(1.46,Math.sqrt(fx*fy)/ratio));
    air.style.top=grove.offsetTop+'px';
    const spots=[];
    for(const {pos,data} of sprays){
      const x=(pos[0]*fx+dx)/ratio,y=(pos[1]*fy+dy)/ratio;
      if(x<margin+10||x>w-10||y<.09*h||y>h*.64)continue;
      spots.push({x,y,data,angle:data[4]*rad+sy*.27});
    }
    spots.sort((a,b)=>a.x-b.x);
    const frag=document.createDocumentFragment();
    tips=[];
    const count=Math.min(small?7:11,spots.length);
    for(let i=0;i<count;i++){
      const {x,y,data,angle}=spots[Math.floor((i+.5)*spots.length/count)];
      const size=unit*(.78+data[5]*.26);
      const twig=document.createElement('canvas'),d=160*size;
      twig.width=twig.height=Math.ceil(d*Math.min(ratio,2));
      const g=twig.getContext('2d');
      g.translate(twig.width/2,twig.height/2);
      g.scale(twig.width/204,twig.height/204);g.rotate(angle);
      const {branch,blade,buds}=foliage[data[3]];
      g.lineWidth=1.5;g.strokeStyle=g.fillStyle=colors[0];g.stroke(branch);g.fill(blade);
      g.lineCap='round';g.strokeStyle=colors[2];g.lineWidth=3.3;g.stroke(buds);
      const delay=-8.4+(x-margin)/(w-margin)*1.6+y*.001;
      twig.className='sprig';
      twig.style.cssText='left:'+(x-d/2)+'px;top:'+(y-d/2)+'px;width:'+d+'px;height:'+d+'px;animation-delay:'+delay+'s;--sway:'+(4+2.5*Math.cos(angle))+'deg;opacity:'+(data[2]>0?.86:.63);
      tips.push({node:twig,x:x+Math.sin(angle)*d*.32,y:y-Math.cos(angle)*d*.32,time:-1000});
      frag.append(twig);
    }
    twigs.replaceChildren(frag);
    if(!twigs.parentNode)air.append(twigs);
    // Keep the drifting leaves on their own timeline across wheel events.
    const sizeKey=w+'/'+h;
    if(driftSize!==sizeKey){
      driftSize=sizeKey;
      air.querySelectorAll('.leaf,.mote').forEach(el=>el.remove());
      populateDrift(w,h,small,margin);
    }
    air.classList.add('settled');
    illuminate();
  }
  function populateDrift(w,h,small,margin){
    const frag=document.createDocumentFragment();
    // A wide arc out of the crown with a short updraft, then a soft fall.
    const n=small?8:13;
    for(let i=0;i<n;i++){
      const leaf=i%4===0;
      const flake=document.createElement('i');
      flake.className=leaf?(i%8===0?'leaf amber':'leaf'):'mote';
      const origin=leaf?[.39,.81,.11,.62][i/4]:.03+.81*((i*.618034+.21)%1);
      const x=margin+(w-margin)*origin;
      const y=h*(leaf?[.2,.35,.4,.15][i/4]:(.12+((i*31+21)%49)/100));
      const fall=leaf?Math.min(h-y-12,h*.43):h*(.09+.02*(i%4));
      const run=Math.min(w-x-6,(small?57:96)+i*4);
      const duration=leaf?9+i*.6:5.7+i*.41;
      flake.style.cssText='left:'+x+'px;top:'+y+'px;--dx:'+run+'px;--dy:'+fall+'px;animation-duration:'+duration+'s;animation-delay:'+
        (-duration*((.24+i*.618)%1))+'s';
      frag.append(flake);
    }
    air.append(frag);
  }
  function syncWind(){
    button.setAttribute('aria-pressed',String(on));
    if(!on||!visible()){clearTimeout(timer);air.classList.remove('settled');twigs.replaceChildren();air.replaceChildren();driftSize='';tips=[]}
    else settle();
  }
  button.hidden=false;
  button.addEventListener('click',()=>{
    on=!on;
    try{localStorage.setItem('ab-wind',on?'1':'0')}catch{}
    syncWind();
  });
  document.addEventListener('visibilitychange',syncWind);
  if('IntersectionObserver' in window){
    new IntersectionObserver(([entry])=>{
      inFrame=entry.intersectionRatio>.08;syncWind();
    },{threshold:[0,.08],rootMargin:'-54px 0px 0px 0px'}).observe(canvas);
  }
  const observer=new MutationObserver(syncWind);
  observer.observe(scene,{attributes:true,attributeFilter:['class']});
  for(const el of scene.querySelectorAll('.view'))observer.observe(el,{attributes:true,attributeFilter:['class','inert']});
  for(const dialog of document.querySelectorAll('dialog'))observer.observe(dialog,{attributes:true,attributeFilter:['open']});
  syncWind();
  // During a continuous scroll simplify only the detail that becomes
  // subpixel. One settled frame restores fine leaf tips and bark.
  let detailTimer=0,previousDraw=-Infinity;
  function draw(args,polish=false){
    const {yaw,pitch,tx,ty,scale,targets=[]}=args;
    if(!dimensions())return;
    const key=[yaw,pitch,tx,ty,scale,targets.length].map(v=>v.toFixed(3)).join('/');
    if(key===last&&!polish)return;
    clearTimeout(detailTimer);
    const now=performance.now();
    const moving=!polish&&now-previousDraw<170;
    if(!polish)previousDraw=now;
    if(moving){
      detailTimer=setTimeout(()=>{
        if(key===last&&!document.hidden&&scene.matches('.glide:not(.paused)')&&inFrame)draw(args,true);
        else last='';
      },175);
    }
    last=key;
    const ay=yaw*rad,ax=pitch*rad;
    const sy=Math.sin(ay),cy=Math.cos(ay),sx=Math.sin(ax),cx=Math.cos(ax);
    function project(x,y,z,out){
      x-=1036;y-=424;
      const side=x*cy+z*sy,back=z*cy-x*sy;
      const depth=back*cx+y*sx,f=1740/(1740-depth);
      out[0]=1036+side*f;out[1]=424+(y*cx-back*sx)*f;
      out[2]=depth;out[3]=f;
    }
    const w=width*ratio,h=canvas.height,dx=w*tx/100-crop*ratio,dy=h*ty/100;
    const fx=w*scale/1440,fy=h*scale/820;
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,h);
    ctx.setTransform(fx,0,0,fy,dx,dy);
    ctx.lineJoin='round';ctx.lineCap='round';
    const boost=Math.max(1,Math.min(1.65,1440/(width*scale)));
    const left=-dx/fx,right=(canvas.width-dx)/fx,top=-dy/fy,bottom=(h-dy)/fy;
    // A few points beyond the canopy give the camera a fixed depth reference.
    ctx.globalAlpha=.38;ctx.fillStyle=colors[3];
    for(let i=0;i<64;i++){
      project(596+i*349%928,48+i*57%610,-230-(i*27%340),point);
      const size=i%7===0?2.7:1.55;
      ctx.fillRect(point[0],point[1],size*boost,size*boost);
    }
    for(const limb of limbs){
      let z=0;
      const {nodes,pos}=limb;
      for(let i=0;i<nodes.length;i++){
        const a=nodes[i];
        project(a[0],a[1],a[2],pos[i]);z+=pos[i][2];
      }
      limb.z=z/nodes.length;
      // Use the projected normal to preserve volume even at oblique angles.
      for(let i=0;i<nodes.length;i++){
        const a=pos[Math.max(0,i-1)], b=pos[Math.min(nodes.length-1,i+1)];
        const x=b[0]-a[0],y=b[1]-a[1];
        const radius=nodes[i][3]*pos[i][3]/(Math.sqrt(x*x+y*y)||1);
        pos[i][4]=-y*radius;pos[i][5]=x*radius;
      }
    }
    for(const {data,pos} of sprays)project(data[0],data[1],data[2],pos);
    function crown(front){
      for(const {pos,data} of sprays){
        const blend=data[2]>0?1:0;
        // Keep all foliage at its depth-based opacity, even between wheel ticks.
        const size=1.06*data[5]*pos[3],r=155*size;
        if((front?blend===0:blend===1)||pos[0]+r<left||pos[0]-r>right||pos[1]+r<top||pos[1]-r>bottom)continue;
        ctx.save();ctx.translate(pos[0],pos[1]);ctx.rotate(data[4]*rad+sy*.27);
        ctx.scale(size*(1-.18*Math.abs(sy)),size);
        ctx.globalAlpha=Math.min(1,data[6]*(.78+Math.max(-.36,Math.min(.26,pos[2]/480))));
        const {branch,blade,buds}=foliage[data[3]];
        ctx.strokeStyle=front?colors[0]:colors[1];
        ctx.fillStyle=colors[0];ctx.lineWidth=1.14*boost;
        ctx.stroke(branch);if(front||data[5]>.94)ctx.fill(blade);
        if(front){ctx.strokeStyle=colors[2];ctx.lineWidth=2.7*boost;ctx.stroke(buds)}
        ctx.restore();
      }
    }
    crown(false);
    limbs.sort((a,b)=>a.z-b.z);
    for(const limb of limbs){
      const {pos,n,alpha,z,lit,root}=limb;
      if(pos.every(p=>p[0]<left-65)||pos.every(p=>p[0]>right+65)||pos.every(p=>p[1]<top-65))continue;
      const shade=Math.min(1,Math.max(.32,.8+z/480));
      if(!root){
        ctx.beginPath();curve(limb,0);curve(limb,n-1,true);ctx.closePath();
        ctx.fillStyle=colors[5];ctx.globalAlpha=n>8?.86:.52;ctx.fill();
      }
      for(let layer=0;layer<3;layer++){
        if(moving&&layer===2&&!lit)continue;
        ctx.beginPath();
        for(let j=0;j<n;j++){
          if(moving&&layer===1&&j%2&&n>6)continue;
          if((j%13===2?2:j%4===0||j===n-1?0:1)===layer)curve(limb,j);
        }
        ctx.globalAlpha=alpha*shade*(layer===1?(moving?.92:.72):1);
        ctx.strokeStyle=colors[layer];
        ctx.lineWidth=boost*(layer===0?(lit?2.45:1.55):layer===1?1.12:1.35);
        ctx.stroke();
      }
    }
    crown(true);
    for(const [x,y,z] of model.buds){
      project(x,y,z,point);
      const r=point[3]*(.83+z/1400);
      ctx.globalAlpha=Math.min(1,.87+point[2]/650);
      ctx.drawImage(halo,point[0]-32*r,point[1]-32*r,64*r,64*r);
      ctx.fillStyle=colors[3];ctx.beginPath();ctx.arc(point[0],point[1],2.65*r,0,tau);ctx.fill();
    }
    // A short extension connects each real knot to its screen-space link.
    for(const [node,x,y] of targets){
      project(node[0],node[1],node[2],point);
      const endX=(x*ratio-dx)/fx,endY=(y*ratio-dy)/fy;
      ctx.beginPath();ctx.moveTo(point[0],point[1]);
      const bend=Math.min(52,Math.hypot(endX-point[0],endY-point[1])*.34);
      ctx.bezierCurveTo(point[0],point[1]-bend,endX,endY+bend,endX,endY);
      ctx.strokeStyle=colors[5];ctx.globalAlpha=.56;ctx.lineWidth=4*boost;ctx.stroke();
      ctx.strokeStyle=colors[2];ctx.lineWidth=1.6*boost;ctx.stroke();
    }
    if(!grove.classList.contains('spatial'))grove.classList.add('spatial');
    pose={fx,fy,dx,dy,sy};
    settle();
  }
  return {draw,anchors:model.anchors};
};
