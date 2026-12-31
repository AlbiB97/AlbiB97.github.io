(() => {
  'use strict';
  const $ = sel => document.querySelector(sel);
  const all = sel => Array.from(document.querySelectorAll(sel));
  const root = document.documentElement;
  const prefs = new Map();
  if(location.protocol==='file:'){
    const params=new URLSearchParams(location.search);
    for(const key of ['theme','lang','quiet'])if(params.has(key))prefs.set(key,params.get(key));
  }
  const read = key => { if(prefs.has(key))return prefs.get(key);try { return localStorage.getItem('ab-'+key) } catch { return null } };
  const write = (key,value) => { prefs.set(key,value);try { localStorage.setItem('ab-'+key,value) } catch {} };
  const press = (el,state) => el.setAttribute('aria-pressed',String(state));
  const theme = $('#theme'), lang = $('#lang'), menu = $('#menu'), links = $('#links');
  function setTheme(dark) {
    root.dataset.theme = dark ? 'dark' : 'light';
    press(theme,dark);
    all('img[data-light][data-dark]').forEach(img=>{
      const src=img.dataset[root.dataset.theme];
      if(img.getAttribute('src')!==src)img.src=src;
    });
    $('meta[name=theme-color]').content = document.body.classList.contains('selva') ?
      (dark?'#06171e':'#f8f6ec') : (dark?'#0e211f':'#fcf8ee');
  }
  setTheme(read('theme')==='dark');
  theme.onclick=()=>{setTheme(root.dataset.theme!=='dark');write('theme',root.dataset.theme);if(menu)queue()};
  const labels=all('[data-en]').map(el=>[el,el.textContent]);
  function translate(en) {
    root.lang = en?'en':'it';
    labels.forEach(([el,it])=>{el.textContent=en?el.dataset.en:it});
    all('[data-label]').forEach(el=>el.setAttribute('aria-label',el.dataset.label.split('|')[+en]));
    all('img[data-alt]').forEach(img=>img.alt=img.dataset.alt.split('|')[+en]);
    lang.lang = en?'it':'en';
    lang.textContent = lang.lang.toUpperCase();
    lang.setAttribute('aria-label',en?'Italiano':'English');
    const pdf=$('.cv');
    if(pdf)pdf.title=en?'Download CV in Italian':'Scarica il curriculum in PDF';
  }
  translate(read('lang')==='en');
  // Local files may have isolated storage. Carry preferences to the next page.
  if(location.protocol==='file:'){
    document.addEventListener('click',ev=>{
      const a=ev.target.closest('a[href]');
      if(!a || !/^(?:index|lms|radura|progetti|chi-sono|profilo)\.html/.test(a.getAttribute('href').split('/').pop()))return;
      const dest=new URL(a.href);
      dest.searchParams.set('lang',root.lang);
      dest.searchParams.set('theme',root.dataset.theme);
      dest.searchParams.set('quiet',read('quiet')==='1'?'1':'0');
      a.href=dest.href;
    },true);
  }
  lang.onclick=()=>{translate(root.lang!=='en');write('lang',root.lang)};
  if(document.body.classList.contains('radura')){
    // Only the project card opts into this return path. Keep direct visits on the Lab.
    if(new URLSearchParams(location.search).get('from')==='case-lms'){
      all('.player-back,.small-portfolio').forEach(link=>link.hash='case-lms');
    }
    const quietButton=$('.motion'),pref=matchMedia('(prefers-reduced-motion: reduce)');
    function motionState(){
      root.classList.toggle('quiet',pref.matches||read('quiet')==='1');
      press(quietButton,root.classList.contains('quiet'));
      quietButton.disabled=pref.matches;
    }
    motionState();
    pref.addEventListener('change',motionState);
    quietButton.onclick=()=>{write('quiet',root.classList.contains('quiet')?'0':'1');motionState()};
    return;
  }
  function openMenu(open) {
    menu.setAttribute('aria-expanded',String(open));
    links.classList.toggle('visible',open);
  }
  menu.onclick=()=>{openMenu(!links.classList.contains('visible')); if(links.classList.contains('visible')) links.querySelector('a').focus()};
  document.addEventListener('keydown',e=>{if(e.key==='Escape' && links.classList.contains('visible')){openMenu(false);menu.focus()}});
  document.addEventListener('click',e=>{if(!menu.contains(e.target))openMenu(false)});
  document.addEventListener('focusin',e=>{if(!$('.mast').contains(e.target))openMenu(false)});
  matchMedia('(min-width:1051px)').addEventListener('change',()=>openMenu(false));
  const more=$('.more-cases'),cases=$('.cases'),projects=all('.case');
  function expandProjects(open){
    if(!more)return;
    more.setAttribute('aria-expanded',String(open));
    cases.classList.toggle('compact',!open);
  }
  if(more && projects.length>4){
    more.hidden=false;
    expandProjects(false);
    more.onclick=()=>{
      const opening=cases.classList.contains('compact');
      expandProjects(opening);
      if(opening)projects[4].querySelector('summary').focus({preventScroll:true});
      (opening?projects[4]:more).scrollIntoView({block:'nearest'});
    };
    cases.addEventListener('beforematch',()=>expandProjects(true));
  }
  // Keep the summary and the first action together on short screens.
  for(const detail of all('.case,.design-note,.quick-lab')){
    detail.addEventListener('toggle',()=>{
      if(!detail.open)return;
      const title=detail.querySelector('summary').getBoundingClientRect();
      if(title.bottom<=0 || title.top>=innerHeight)return;
      const top=$('.mast').offsetHeight+12;
      const overflow=detail.getBoundingClientRect().bottom-innerHeight+12;
      if(overflow>0 && title.top>top){
        window.scrollBy({top:Math.min(overflow,title.top-top),behavior:'instant'});
      }
    });
  }
  function followDetail(id=location.hash.slice(1)){
    const el=id&&document.getElementById(id);
    if(el?.matches('details.case,details.topic')){
      if(projects.indexOf(el)>=4)expandProjects(true);

      el.open=true;
      el.querySelector('summary').focus({preventScroll:true});
      el.scrollIntoView({behavior:'instant'});
      return true;
    }
    return false;
  }
  window.addEventListener('hashchange',()=>followDetail());
  const source=$('#source-check');
  if(source){
    const choices=all('#source-check .answers button'), responses=all('.explanation p');
    const finder=$('.finder'),review=$('.review'),query=$('#query'),hint=$('.hitcount');
    const samples=all('.samples button'),extracts=all('.extracts article');
    const clean=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const index=extracts.map(el=>clean(el.dataset.terms+' '+el.textContent+' '+Array.from(el.querySelectorAll('[data-en]'),node=>node.dataset.en).join(' ')).split(/[^a-z0-9]+/));
    function find(){
      const keywords=clean(query.value).split(/[^a-z0-9]+/).filter(w=>w==='pc'||w.length>=3&&!['per','come','posso','che','una','con','the','can','how','get','possa','fare','dove','del','della','voglio','devo','and','for','what','are','can','need','you','vorrei','avere','richiesta','quanto'].includes(w));
      let n=0;
      extracts.forEach((card,i)=>{
        const matches=keywords.some(word=>index[i].some(entry=>entry===word||(word.length>=4&&entry.startsWith(word))));
        card.hidden=!!query.value.trim()&&!matches;
        if(!card.hidden)n++;
        card.querySelector('details').open=false;
      });
      samples.forEach(btn=>press(btn,btn.textContent===query.value));
      hint.textContent=(root.lang==='it'?'Fonti trovate · ':'Sources found · ')+n;
      $('.nohit').hidden=n!==0;
    }
    function answer(i){
      choices.forEach((b,j)=>press(b,i===j));
      responses.forEach((p,j)=>p.hidden=j!==i);
      source.classList.toggle('reveal',i>=0);
      source.scrollTop=i<0?0:source.scrollHeight;
    }
    function mode(test){
      finder.hidden=test;review.hidden=!test;
      press($('.find-mode'),!test);press($('.test-mode'),test);
      answer(-1);
    }
    all('[data-verify]').forEach(btn=>btn.onclick=()=>{
      query.placeholder=root.lang==='it'?'Sala, software, portatile…':'Room, software, laptop…';
      query.value=samples[0].textContent;
      mode(true);find();source.showModal();source.scrollTop=0;
    });
    query.oninput=find;
    $('.querybar').onsubmit=e=>{e.preventDefault();find();query.blur()};
    samples.forEach(btn=>btn.onclick=()=>{query.value=btn.textContent;find()});
    $('.find-mode').onclick=()=>mode(false);
    $('.test-mode').onclick=()=>mode(true);
    $('.check-room').onclick=()=>{mode(true);$('.test-mode').focus({preventScroll:true})};
    choices.forEach((b,j)=>b.onclick=()=>answer(j));
    source.querySelector('.again').onclick=()=>{answer(-1);choices[0].focus({preventScroll:true})};
    source.querySelector('.exit').onclick=()=>source.close();
    source.querySelector('a').onclick=()=>source.close();
    source.addEventListener('click',e=>{
      const b=source.getBoundingClientRect();
      if(e.target===source&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom))source.close()
    });
  }
  const atlas=$('.atlas'),views=all('.view'),camera=$('.camera'),tree=$('.grove .fibres'),hills=$('.relief');
  const nav=all('#links a:not(.cv)'),head=$('.mast'),motion=$('.motion');
  const system=matchMedia('(prefers-reduced-motion: reduce)'), narrow=matchMedia('(max-width:760px), (max-width:960px) and (max-aspect-ratio:4/5)'), touchOnly=matchMedia('(pointer: coarse) and (hover: none)');
  const previous=$('.previous'), next=$('.rail .next'), captions=all('.next > span'),ticks=all('.ticks i');
  let current=-1;
  function showStep(index){
    if(index===current)return;
    previous.hidden=!index;
    previous.href='#'+stops[Math.max(0,index-1)];
    next.href='#'+(stops[index+1]||'progetti');
    captions.forEach((v,i)=>{v.hidden=i!==index});
    ticks.forEach((v,i)=>v.classList.toggle('here',i===index));
    current=index;
  }
  const stops=['inizio','innovazione','lab','media-education'], last=stops.length-1;
  const parts=[...stops,'progetti','percorso','contatti'].map(id=>document.getElementById(id)).filter(Boolean);
  const clamp=v=>Math.min(1,Math.max(0,v)),ease=t=>t*t*(3-2*t);
  let frame=0;
  // Anchor links retain browser history and native scrolling. Give the camera
  // its own duration so that a short jump still follows a visible arc.
  const poses = {
    wide:[[0,0,1],[-28.7,-24,1.76],[-86,-6,1.91],[-35,-49,1.5]],
    small:[[0,0,1],[-29,-24,1.68],[-80,-4,1.8],[-34,-53,1.5]]
  };
  const groups=views.map(el=>el.querySelector('.gates,.points'));
  const orbit=$('.orbit'),stars=$('.sky-plane'),near=$('.near-plane');
  const meter=$('.viewport-meter'),stills=all('.view .still');
  const landscape=matchMedia('(min-width:625px) and (max-height:500px)');
  const portrait=()=>narrow.matches && !landscape.matches;
  // Release the nearer planes from the background as the camera travels.
  function depth(small,arc,across,exit){
    const sweep=arc*(across?-1:1);
    const yaw=sweep*(small?13:10);
    const pitch=arc*5-exit*6;
    const turning=Math.abs(yaw)+Math.abs(pitch)>.05;
    orbit.style.transform=turning?'perspective('+(small?840:1550)+'px) rotateY('+yaw+'deg) rotateX('+pitch+'deg)':'none';
    near.style.transform='translate3d('+(sweep*6)+'%,'+(-arc*6)+'%,'+(arc*36)+'px)';
    stars.style.transform='translate3d('+(-sweep*8)+'%,'+(arc*9)+'%,-75px)';
  }
  const grove=$('.grove');
  let renderer=null,drag=null,manualAngle=0,release=0;
  if(grove&&window.createPortfolioTree&&!touchOnly.matches){
    try{renderer=window.createPortfolioTree(grove)}catch(error){console.warn('SVG fallback',error)}
    if(renderer){
      // Keep clicks on real links until a horizontal intent is clear.
      let suppress=null;
      camera.addEventListener('pointerdown',ev=>{
        suppress=null;
        if(!renderer||!ev.isPrimary||ev.button!==0||!atlas.classList.contains('glide')||
          !ev.target.closest('.grove,.gate,.pin'))return;
        drag={id:ev.pointerId,start:ev.clientX,y:ev.clientY,angle:manualAngle,active:false};
        release=0;
      });
      camera.addEventListener('dragstart',ev=>{if(drag)ev.preventDefault()});
      camera.addEventListener('pointermove',ev=>{
        if(drag?.id!==ev.pointerId)return;
        const delta=ev.clientX-drag.start,dy=Math.abs(ev.clientY-drag.y);
        if(!drag.active){
          if(dy>7&&dy>Math.abs(delta)){drag=null;return}
          if(Math.abs(delta)<8||Math.abs(delta)<dy*1.25)return;
          drag.active=true;
          camera.setPointerCapture(ev.pointerId);
          grove.classList.add('dragging');
        }
        manualAngle=Math.max(-48,Math.min(48,drag.angle+delta/Math.min(innerWidth,850)*96));
        queue();
      });
      const endDrag=ev=>{
        if(drag?.id!==ev.pointerId)return;
        if(drag.active)suppress=performance.now();
        release=performance.now();
        drag=null;grove.classList.remove('dragging');queue();
      };
      for(const event of ['pointerup','pointercancel','lostpointercapture'])window.addEventListener(event,endDrag);
      camera.addEventListener('click',ev=>{
        if(ev.detail&&suppress!==null&&performance.now()-suppress<500){
          ev.preventDefault();ev.stopPropagation();
        }
      },true);
    }
  }
  const anchors=renderer?.anchors;
  let targets=[];
  function measureLinks(){
    if(!renderer)return;
    // Canvas starts at the crop boundary, not the edge of the wide SVG.
    const edge=Math.max(0,grove.offsetLeft);
    targets=groups.map((group,i)=>group.offsetWidth===0?[]:Array.from(group.children,(el,j)=>[
      anchors[i][j],group.offsetLeft+el.offsetLeft-edge,group.offsetTop+el.offsetTop-grove.offsetTop
    ]));
  }
  function paintVolume(scale,tx,ty,arc,across,exit,active){
    if(!renderer)return;
    // Release is measured in time, so slower devices do not prolong the drag.
    if(!drag&&manualAngle){
      const now=performance.now();
      manualAngle*=Math.exp(-Math.max(0,now-release)/106);
      release=now;
      if(Math.abs(manualAngle)<.18)manualAngle=0;
    }
    const angle=manualAngle;
    const sweep=arc*(across?-1:1);
    const yaw=angle+sweep*15+(position<=1?position*11:position<=2?11-(position-1)*21:-10+(position-2)*16);
    const pitch=5*arc-5*exit+angle*.09;
    try{
      renderer.draw({yaw,pitch,tx,ty,scale,targets:targets[active]});
    }catch(error){
      console.warn('SVG fallback',error);
      renderer=null;$('.wind').hidden=true;grove.classList.remove('spatial');queue();return;
    }
    if(!drag&&manualAngle)queue();
  }
  let flight=null,position=0;
  function interrupt(){
    if(flight){flight=null;queue()}
  }
  const normPath=p=>location.protocol!=='file:'?p.replace(/\/index\.html$/,'/'):p;
  function cleanUrl(){
    const path=normPath(location.pathname);
    if(location.hash||path!==location.pathname){
      try{history.replaceState(null,'',path+location.search)}catch{}
    }
  }
  document.addEventListener('click',ev=>{
    const a=ev.target.closest('a[href*="#"]');
    if(!a||ev.defaultPrevented||ev.button||ev.altKey||ev.ctrlKey||ev.metaKey||ev.shiftKey)return;
    if(a.origin!==location.origin)return;
    const norm=p=>p.replace(/\/index\.html$/,'/');
    if(norm(a.pathname)!==norm(location.pathname)||a.search!==location.search)return;
    const id=a.hash.slice(1);
    if(!id)return;
    if(atlas){
      interrupt();
      const to=stops.indexOf(id);
      if(to>=0&&atlas.classList.contains('glide')&&Math.abs(camera.getBoundingClientRect().top-head.offsetHeight)<=2){
        ev.preventDefault();
        cleanUrl();
        const distance=Math.abs(to-position);
        if(distance>=.08){
          flight={from:position,to,start:performance.now(),duration:Math.min(900,370+distance*315),focus:ev.detail===0};
          queue();
        }else if(ev.detail===0){
          views[to].querySelector('h1,h2')?.focus({preventScroll:true});
        }
        return;
      }
    }
    if(followDetail(id)){
      ev.preventDefault();
      cleanUrl();
      return;
    }
    const target=document.getElementById(id);
    if(!target)return;
    ev.preventDefault();
    cleanUrl();
    target.scrollIntoView({block:'start'});
  });
  if(atlas){
    window.addEventListener('popstate',interrupt);
    window.addEventListener('hashchange',()=>{
      if(flight&&location.hash!=='#'+stops[flight.to])interrupt();
    });
    for(const name of ['wheel','touchstart','pointerdown','keydown','pagehide']){
      window.addEventListener(name,interrupt,{passive:true});
    }
  }
  function draw(p,exit){
    const mix=(a,b,t)=>a+(b-a)*t;
    let start=Math.min(last-1,Math.floor(p)),end=start+1;
    let u=.65*(p-start)+.35*ease(p-start);
    if(flight){
      const t=clamp((performance.now()-flight.start)/flight.duration);
      if(t<1){
        start=flight.from; end=flight.to; u=ease(t);
        window.scrollTo({top:mix(start,end,u)*stepSize,behavior:'instant'});
        queue();
      }else{
        start=end=flight.to;u=0;
        window.scrollTo({top:end*stepSize,behavior:'instant'});
        if(flight.focus)views[end].querySelector('h1,h2').focus({preventScroll:true});
        flight=null;
      }
    }
    const small=portrait(), stopsXY=small?poses.small:poses.wide;
    const pose=(v,i)=>{
      const j=Math.min(last-1,Math.floor(v));
      return mix(stopsXY[j][i],stopsXY[j+1][i],v-j);
    };
    const between=i=>mix(pose(start,i),pose(end,i),u);
    const arc=Math.sin(u*Math.PI)*Math.min(1,Math.abs(end-start));
    // Pull back around the fork. Compensate for zoom around the crown,
    // keeping the illustrated paths continuous in both directions.
    const across=Math.min(start,end)>=1;
    const pull=arc*(across ? .36 : .045)-exit*.25;
    const scale=between(2)-pull;
    const tx=between(0)+pull*70+arc*(across?1.6:-3.6);
    const ty=between(1)+pull*30+arc*(across?13:-9)-exit*5;
    // Supersample only on low-density screens so the SVG stays crisp at full zoom.
    const density=!renderer&&devicePixelRatio<1.6?(small?1.9:1.55):1;
    const size=(density*100)+'%';
    if(tree.style.width!==size)tree.style.width=tree.style.height=size;
    tree.style.transform='translate3d('+(tx/density)+'%,'+(ty/density)+'%,0) scale('+(scale/density)+')';
    position=mix(start,end,u);
    if(!renderer)depth(small,arc,across,exit);

    hills.style.transform='translate3d('+(-position*2.7)+'%,'+(position*2-exit*8)+'%,0) scale('+(1+position*.072+arc*.054)+')';
    const active=u<.5?Math.round(start):Math.round(end);
    if(active!==current){
      if(current>=0)atlas.classList.add('moving');
      for(const [i,el] of views.entries())el.inert=i!==active;
      atlas.style.setProperty('--rise',active<current?'-8px':'8px');
      showStep(active);
    }
    paintVolume(scale,tx,ty,arc,across,exit,active);
    return stops[current];
  }
  // Short landscape windows keep ordinary vertical scrolling, with a
  // separate travelling perspective for each full-height illustration.
  function drawFlow(h){
    for(const [i,view] of views.entries()){
      const box=view.getBoundingClientRect();
      if(box.bottom<h||box.top>innerHeight)continue;
      const t=2*clamp((box.top-h+box.height)/(innerHeight-h+box.height))-1;
      stills[i].style.transform='perspective(1100px) translateY('+(-t*9)+'%) rotateY('+(t*11)+'deg) scale('+(1.08-t*.085)+')';
      groups[i].style.transform='translateY('+(-t*2)+'%)';
    }
  }
  const herePlayer=!!$('.player');
  function paint(){
    frame=0;

    let active=herePlayer?'lab':'';
    const total=root.scrollHeight-innerHeight;
    if(!root.classList.contains('quiet')&&atlas){
      head.style.setProperty('--read',clamp(scrollY/Math.max(1,total)));
      if(!atlas.classList.contains('glide')&&!atlas.classList.contains('paused'))drawFlow(head.offsetHeight);
    }
    for(const part of parts)if(part.getBoundingClientRect().top<=innerHeight*.42)active=part.id;
    if(atlas?.classList.contains('glide')){
      const rect=atlas.getBoundingClientRect(),h=head.offsetHeight;
      if(rect.bottom>h && rect.top<=innerHeight){
        const p=last*clamp((h-rect.top)/Math.max(1,atlas.offsetHeight-camera.offsetHeight));
        const exit=ease(clamp((innerHeight-rect.bottom)/camera.offsetHeight));
        const id=draw(p,exit);
        if(rect.bottom>innerHeight*.42)active=id;

      }
    }
    if(innerHeight+scrollY>=root.scrollHeight-4)active='contatti';
    for(const a of nav){
      if(a.hash==='#'+active){
        if(!a.hasAttribute('aria-current'))a.setAttribute('aria-current','location');
      }else if(a.hasAttribute('aria-current'))a.removeAttribute('aria-current');
    }
  }
  function queue(){if(!frame)frame=requestAnimationFrame(paint)}
  const intros=all('.view .intro');
  let stepSize=0;
  const headings=all('.intro h1,.intro h2');
  headings.forEach(h=>h.tabIndex=-1);
  function motionPref(){
    const quiet=system.matches||read('quiet')==='1';
    root.classList.toggle('quiet',quiet);
    press(motion,quiet);motion.disabled=system.matches;

    if(quiet)head.style.removeProperty('--read');
    if(atlas){
      const oldStep=stepSize,oldPosition=position,wasGliding=atlas.classList.contains('glide');
      // Reserve real room for the translated text before placing the canopy.
      if(portrait()){
        const edge=Math.max(...intros.map(el=>el.offsetTop+el.offsetHeight))+12;
        atlas.style.setProperty('--min-shot',(edge+(meter.offsetHeight<607?240:284))+'px');
        atlas.style.setProperty('--sky','max(40%, '+edge+'px)');
      }else{
        atlas.style.removeProperty('--sky');
        const textHeight=Math.max(...intros.map(el=>el.offsetHeight));
        atlas.style.setProperty('--min-shot',Math.ceil(textHeight+(landscape.matches?40:140))+'px');
      }
      const available=meter.offsetHeight;
      const shot=parseFloat(getComputedStyle(atlas).minHeight);
      const glide=!quiet && available>=430 && available+1>=shot;
      atlas.classList.toggle('glide',glide);
      stepSize=$('#innovazione').offsetTop;
      if(glide)measureLinks();
      if(oldStep && oldStep!==stepSize && !flight && !touchOnly.matches){
        const at=stops.indexOf(location.hash.slice(1));
        const loc=wasGliding?oldPosition:scrollY/oldStep;
        if(scrollY<=last*oldStep+2 && (wasGliding||at>=0&&Math.abs(loc-at)<.2)){
          window.scrollTo({top:Math.round(loc*stepSize),behavior:'instant'});
        }
      }
      if(glide || quiet)stills.forEach(el=>el.style.removeProperty('transform'));
      if(!glide){
        grove.classList.remove('dragging');
        manualAngle=0;drag=null;
        flight=null;current=-1;atlas.classList.remove('moving');
        views.forEach((el,i)=>{el.inert=false;groups[i].style.removeProperty('transform')});
      }
    }
    paint();
  }
  motion.onclick=()=>{write('quiet',root.classList.contains('quiet')?'0':'1');motionPref()};
  all('.switch').forEach(button=>button.onclick=()=>{
    const el=button.closest('.view');
    const on=el.classList.toggle('expanded-list');
    button.setAttribute('aria-expanded',String(on));
    measureLinks();queue();
    document.getElementById(stops[views.indexOf(el)]).scrollIntoView({block:'start'});
  });
  system.addEventListener('change',motionPref);
  touchOnly.addEventListener('change',motionPref);
  motionPref();
  if(atlas && 'ResizeObserver' in window){
    const observer=new ResizeObserver(motionPref);
    intros.forEach(el=>observer.observe(el));
  }
  followDetail();
  if(location.protocol!=='file:'&&location.pathname.endsWith('/index.html')){
    requestAnimationFrame(cleanUrl);
  }
  // Native fragment navigation can clear focus after the deferred script.
  // Restore it once, without overriding user focus or back-forward restoration.
  window.addEventListener('pageshow',event=>{
    if(event.persisted || !document.getElementById(location.hash.slice(1))?.matches('details.case,details.topic'))return;
    requestAnimationFrame(()=>{
      if(document.activeElement===document.body)followDetail();
    });
  },{once:true});
  if(atlas && 'IntersectionObserver' in window){
    new IntersectionObserver(([entry])=>{
      atlas.classList.toggle('paused',!entry.isIntersecting);

    }).observe(atlas);
  }
  let lastWidth=innerWidth;
  window.addEventListener('resize',()=>{if(touchOnly.matches&&innerWidth===lastWidth){queue();return}lastWidth=innerWidth;motionPref()},{passive:true});
  for(const name of ['scroll','pageshow','load'])window.addEventListener(name,queue,{passive:true});
})();
