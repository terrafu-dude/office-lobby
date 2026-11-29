/**
 * office-floor — v2 "living floor" office for the :9119 dashboard.
 *
 * Self-contained (vanilla, no deps) engine injected into the dashboard's
 * index.html. Hooks the app's OWN gateway WebSocket (reuses its auth) and
 * provides:
 *   • the floating 💭/AGENT think & reply bubbles
 *   • a 🏢 nav item + floating button opening the designable office floor
 *   • the floor: isometric grid, default desks (one per profile) + a lobby,
 *     every profile a 2D agent sprite (seated+working at its desk with the
 *     task title, walking to the lobby when idle, offline = dark desk)
 *   • design mode: place/remove/assign desks; click an agent for stats
 *   • layout + light XP/level persisted to localStorage
 */
(function () {
  'use strict'
  /* ------------------------------ consts ------------------------------ */
  var TYPES = new Set(['reasoning.delta','thinking.delta','message.delta','tool.start','message.start','message.complete','streaming'])
  var ASSET = '/office-assets/'
  var TW = 64, TH = 42
  var MAX_M = 700, MAX_T = 240
  var PROFILES = ['default','coder','writer','researcher','sysop']
  var COLORS = { default:'#3b82f6', coder:'#f59e0b', writer:'#10b981', researcher:'#8b5cf6', sysop:'#14b8a6' }
  var LOBBY_SPOTS = [{x:1,y:3},{x:3,y:3},{x:5,y:3},{x:7,y:3},{x:0,y:4},{x:2,y:4},{x:4,y:4},{x:6,y:4}]

  /* ------------------------------ helpers ------------------------------ */
  function el(t,s,x){ var e=document.createElement(t); if(s)e.style.cssText=s; if(x!=null)e.textContent=x; return e }
  function isoX(x,y){ return (x-y)*TW/2 }
  function isoY(x,y){ return (x+y)*TH/2 }
  function deskFor(p){ for(var i=0;i<room.desks.length;i++) if(room.desks[i].profile===p) return room.desks[i]; return null }
  function deskAt(x,y){ for(var i=0;i<room.desks.length;i++) if(room.desks[i].x===x&&room.desks[i].y===y) return room.desks[i]; return null }

  /* --------------------------- room + persist -------------------------- */
  function defaultRoom(){
    var desks=[], xs=[1,3,5,1,3], ys=[1,1,1,2,2]
    for(var i=0;i<PROFILES.length;i++) desks.push({ id:'d'+i, x:xs[i], y:ys[i], profile:PROFILES[i] })
    return { gridW:8, gridH:5, desks:desks, lobby:{ x1:0, y1:3, x2:7, y2:4 } }
  }
  function load(){ try{ var r=JSON.parse(localStorage.getItem('office.layout')||'null'); if(r&&r.desks)return r }catch(e){} return defaultRoom() }
  var room = load()
  function save(){ try{ localStorage.setItem('office.layout', JSON.stringify(room)) }catch(e){} }

  /* ----------------------------- agents ------------------------------- */
  var AGENTS = {}
  var spotIdx = 0
  function lobbySpot(){ var s=LOBBY_SPOTS[spotIdx % LOBBY_SPOTS.length]; spotIdx++; return s }
  function setSprite(a,row,col){ a.sprite.style.backgroundPosition=((col-1)*50)+'% '+((row-1)*33.333)+'%' }
  function ensure(p){
    if(AGENTS[p]) return AGENTS[p]
    var d=deskFor(p), s=lobbySpot()
    var a={ profile:p, state:'offline', curX:d?d.x:s.x, curY:d?d.y:s.y, tgtX:d?d.x:s.x, tgtY:d?d.y:s.y,
      moving:false, tasks:0, tokens:0, xp:0, title:'',
      sprite:el('div','position:absolute;width:46px;height:46px;background-image:url('+ASSET+'agent-sprite-sheet.png);background-size:300% 400%;background-repeat:no-repeat;image-rendering:pixelated;transition:left .5s,top .5s;z-index:10;display:none;'),
      label:el('div','position:absolute;font:700 9px ui-sans-serif;color:#e6e8ee;text-shadow:0 1px 3px #000;pointer-events:none;z-index:11;display:none;') }
    a.sprite.appendChild(el('div','position:absolute;inset:0;mix-blend-mode:multiply;background:'+(COLORS[p]||'#888')+';opacity:.32;'))
    a.label.textContent=p
    AGENTS[p]=a
    return a
  }
  function goDesk(p){ var a=ensure(p), d=deskFor(p); if(!d)return; a.want='desk'; a.tgtX=d.x; a.tgtY=d.y; a.moving=true; a.sprite.style.display='block'; a.label.style.display='block' }
  function goLobby(p){ var a=ensure(p), s=lobbySpot(); a.want='lobby'; a.tgtX=s.x; a.tgtY=s.y; a.moving=true; a.sprite.style.display='block'; a.label.style.display='block' }
  function startBusy(p,pose,title){ var a=ensure(p); a.state=pose||'working'; if(a.moving){ } else goDesk(p); if(title)a.title=title; a.sprite.style.display='block'; a.label.style.display='block' }
  function startIdle(p){ var a=ensure(p); a.state='idle'; if(Math.abs(a.curX-a.tgtX)>0.01||Math.abs(a.curY-a.tgtY)>0.01){} goLobby(p); a.state='walking' }
  function levelOf(a){ return Math.floor((a.xp||0)/100)+1 }

  /* ----------------------------- DOM shell ---------------------------- */
  var officeBtn=el('button','position:fixed;right:16px;bottom:16px;z-index:100000;pointer-events:auto;cursor:pointer;background:#16181d;color:#fff;border:1px solid rgba(255,255,255,.24);border-radius:999px;padding:7px 13px;font-size:12px;font-weight:700;box-shadow:0 6px 18px rgba(0,0,0,.34);','🏢 Office')
  officeBtn.onclick=toggle; document.documentElement.appendChild(officeBtn)

  var modal=el('div','position:fixed;inset:0;z-index:100010;display:none;flex-direction:column;color:#e6e8ee;overflow:auto;font-family:ui-sans-serif,system-ui,sans-serif;background:linear-gradient(rgba(8,10,14,.9),rgba(8,10,14,.95)),url('+ASSET+'office-scene.png) center/cover fixed;')
  var head=el('div','display:flex;align-items:center;justify-content:space-between;gap:10px;padding:16px 22px 0;position:relative;z-index:3;')
  head.appendChild(el('h2','font-size:22px;font-weight:900;color:#fff;margin:0;text-shadow:0 2px 10px rgba(0,0,0,.6);','Agent Office'))
  var hR=el('div','display:flex;align-items:center;gap:8px;')
  var des=el('button','cursor:pointer;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:8px;padding:4px 10px;font-size:12px;','🎨 Design: off')
  des.onclick=function(){ isDesign=!isDesign; des.textContent='🎨 Design: '+(isDesign?'on':'off'); render() }
  var clo=el('button','cursor:pointer;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:8px;padding:4px 12px;font-size:13px;','✕ Close'); clo.onclick=toggle
  hR.appendChild(des); hR.appendChild(clo); head.appendChild(hR)
  var status=el('div','font-size:12px;color:#9aa5b1;padding:2px 22px 6px;position:relative;z-index:3;')
  var floorWrap=el('div','flex:1;position:relative;overflow:hidden;min-height:520px;padding:0 20px 24px;')
  modal.appendChild(head); modal.appendChild(status); modal.appendChild(floorWrap)
  document.documentElement.appendChild(modal)
  var isDesign=false, open=false, panel=null

  function sx(x){ return TW*0.5*room.gridW + 48 + isoX(x,0) }
  function sy(y){ return TH*0.5*room.gridH + 24 + isoY(0,y) }

  /* ------------------------------- render ----------------------------- */
  function render(){
    floorWrap.querySelectorAll('*').forEach(function(nd){ nd.remove() })
    for(var x=0;x<room.gridW;x++) for(var y=0;y<room.gridH;y++){
      var inL=(x>=room.lobby.x1&&x<=room.lobby.x2&&y>=room.lobby.y1&&y<=room.lobby.y2)
      var t=el('div','position:absolute;width:'+TW+'px;height:'+TH+'px;left:'+(sx(x)+isoX(0,y))+'px;top:'+(sy(y)+isoY(x,0))+'px;clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%);background:'+(inL?'rgba(120,170,200,.30)':'rgba(120,150,180,.13)')+';')
      if(isDesign&&!inL&&!deskAt(x,y)){ t.style.boxShadow='inset 0 0 0 1px rgba(255,255,255,.55)'; t.style.cursor='pointer'; t.onclick=(function(X,Y){ return function(){ addDesk(X,Y) } })(x,y) }
      floorWrap.appendChild(t)
    }
    room.desks.forEach(renderDesk)
    Object.keys(AGENTS).forEach(function(p){ renderAgentSprite(AGENTS[p]) })
    if(status.textContent.indexOf('·')<0||true) status.textContent=room.desks.length+' desks · '+Object.keys(AGENTS).length+' agents · '+room.gridW+'×'+room.gridH+' grid'
  }
  function renderDesk(d){
    var p=room && d.profile
    var w=el('div','position:absolute;width:64px;height:60px;left:'+(sx(d.x)+isoX(0,d.y)-32)+'px;top:'+(sy(d.y)+isoY(d.x,0)-46)+'px;z-index:5;cursor:pointer;')
    var desk=el('div','position:absolute;left:0;top:0;width:64px;height:48px;background:url('+ASSET+'desk.png) center/cover;image-rendering:pixelated;'+(d.profile?'filter:brightness(1.05)':'filter:brightness(.4)'))
    w.appendChild(desk)
    if(d.profile){ w.appendChild(el('div','position:absolute;left:0;top:44px;width:64px;text-align:center;font:700 10px ui-sans-serif;color:#dbeafe;text-shadow:0 1px 3px #000;','● '+d.profile)) }
    var ag=AGENTS[d.profile]
    if(d.profile&&ag&&ag.state!=='idle'&&ag.title){ w.appendChild(el('div','position:absolute;left:0;top:-15px;width:64px;text-align:center;background:rgba(59,130,246,.28);border:1px solid rgba(255,255,255,.3);border-radius:5px;font:600 8px ui-sans-serif;color:#bfdbfe;overflow:hidden;white-space:nowrap;padding:1px 3px;','📍 '+ag.title)) }
    w.onclick=function(ev){ ev.stopPropagation(); isDesign?selectDesk(d):(d.profile&&selectAgent(d.profile)) }
    floorWrap.appendChild(w)
  }
  function renderAgentSprite(a){
    var or=a.moving?(2):(a.state==='idle'?1:(a.state==='working'?3:(a.state==='thinking'?3:2)))
    setSprite(a, or, a.state==='idle'?1:3)
    a.sprite.style.display='block'; a.label.style.display='block'
    floorWrap.appendChild(a.sprite); floorWrap.appendChild(a.label)
    positionAgent(a)
  }
  function positionAgent(a){
    var seated = !a.moving && (a.state==='working'||a.state==='thinking')
    var px=sx(Math.floor(a.curX))+isoX(0,Math.floor(a.curY))-23
    var py=sy(Math.floor(a.curY))+isoY(Math.floor(a.curX),0)-(seated?56:74)
    a.sprite.style.left=px+'px'; a.sprite.style.top=py+'px'
    a.sprite.style.zIndex=Math.floor(a.curY+a.curX)+10
    a.label.style.left=px-8+'px'; a.label.style.top=(py+46)+'px'
    a.label.style.zIndex=Math.floor(a.curY+a.curX)+11
  }

  /* ------------------------- design / selection ----------------------- */
  function addDesk(x,y){ if(deskAt(x,y))return; room.desks.push({id:'d'+Date.now(),x:x,y:y,profile:null}); save(); render() }
  function closePanel(){ if(panel){ panel.remove(); panel=null } }
  function selectDesk(d){
    closePanel()
    panel=el('div','position:absolute;left:36px;top:110px;z-index:40;width:220px;background:rgba(10,14,20,.96);border:1px solid rgba(80,140,255,.5);border-radius:12px;padding:12px;box-shadow:0 12px 30px rgba(0,0,0,.5);')
    panel.appendChild(el('div','font-size:12px;font-weight:700;color:#dbeafe;margin-bottom:8px;','Assign a worker to this desk'))
    var sol=el('select','width:100%;margin-bottom:8px;background:#0c1116;color:#e6e8ee;border:1px solid rgba(255,255,255,.2);border-radius:6px;padding:4px;')
    sol.appendChild(el('option','','— none —'))
    PROFILES.forEach(function(p){ var o=el('option','',p); if(deskFor(p)&&deskFor(p)!==d)o.disabled=true; sol.appendChild(o) })
    sol.value=d.profile||''
    sol.onchange=function(){ if(d.profile)AGENTS[d.profile]&&(delete AGENTS[d.profile]); d.profile=sol.value||null; save(); closePanel(); render() }
    panel.appendChild(sol)
    var rm=el('button','cursor:pointer;background:rgba(239,68,68,.2);border:1px solid rgba(239,68,68,.5);color:#fecaca;border-radius:6px;padding:4px 8px;font-size:11px;margin-right:8px;','Remove desk')
    rm.onclick=function(){ room.desks=room.desks.filter(function(x){return x!==d}); if(d.profile&&AGENTS[d.profile])delete AGENTS[d.profile]; save(); closePanel(); render() }
    var cn=el('button','cursor:pointer;background:transparent;border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:6px;padding:4px 8px;font-size:11px;','close'); cn.onclick=closePanel
    panel.appendChild(rm); panel.appendChild(cn); floorWrap.appendChild(panel)
  }
  function selectAgent(p){
    closePanel(); var a=ensure(p)
    panel=el('div','position:absolute;right:22px;top:96px;z-index:40;width:240px;background:rgba(10,14,20,.96);border:1px solid rgba(255,255,255,.2);border-radius:12px;padding:14px;box-shadow:0 12px 30px rgba(0,0,0,.5);')
    panel.appendChild(el('div','font-size:14px;font-weight:800;color:#fff;',p+' · agent'))
    panel.appendChild(el('div','margin:6px 0;font-size:12px;color:#cbd5e1;','state: <b style="color:#4c9dff">'+a.state+'</b>'))
    if(a.title) panel.appendChild(el('div','font-size:12px;color:#cbd5e1;margin-bottom:4px;','task: <b style="color:#e6e8ee">'+a.title+'</b>'))
    panel.appendChild(el('div','margin-top:10px;border-top:1px solid rgba(255,255,255,.12);padding-top:8px;font-size:12px;color:#9aa5b1;',
      'tasks this shift: <b style="color:#e6e8ee">'+a.tasks+'</b> · tokens: <b style="color:#e6e8ee">'+a.tokens.toFixed(0)+'</b><br>xp: <b style="color:#e6e8ee">'+(a.xp||0)+'</b> · level <b style="color:#f59e0b">'+levelOf(a)+'</b>'))
    var cn=el('div','margin-top:10px;text-align:right;')
    cn.appendChild(el('button','cursor:pointer;background:transparent;border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:6px;padding:2px 10px;font-size:11px;','close')).onclick=closePanel
    panel.appendChild(cn); floorWrap.appendChild(panel)
  }

  /* ----------------------------- animation ---------------------------- */
  var step=0
  setInterval(function(){
    step++
    Object.keys(AGENTS).forEach(function(p){
      var a=AGENTS[p]
      if(a.moving){
        var dx=a.tgtX-a.curX, dy=a.tgtY-a.curY, dist=Math.abs(dx)+Math.abs(dy)
        var s=Math.min(1,0.22/dist)
        a.curX+=dx*s; a.curY+=dy*s
        if(dist<0.05){ a.curX=a.tgtX; a.curY=a.tgtY; a.moving=false; a.state=(a.want==='desk')?'working':'idle' }
        setSprite(a,2,(step%3)+1)
        if(room) renderAgentSprite(a)
      } else {
        if(a.state==='idle') setSprite(a,1,1+(step%2===0?0:0))
        else if(a.state==='working') setSprite(a,3,1)
        else if(a.state==='thinking') setSprite(a,3,2)
        else if(a.state==='offline'){ a.sprite.style.display='none'; a.label.style.display='none' }
        if(open) renderAgentSprite(a)
      }
    })
  },90)

  /* ------------------------------ event feed --------------------------- */
  function profOf(ev){ var p=(ev&&ev.payload&&ev.payload.profile)||(ev&&ev.profile)||(ev&&ev.session_profile); return typeof p==='string'&&p?p:'' }
  function feed(ev,p,text){
    var a=ensure(p)
    if(ev.type==='reasoning.delta'||ev.type==='thinking.delta'){ startBusy(p,'thinking',a.title||''); if(text)a.xp+=1 }
    else if(ev.type==='message.delta'){ startBusy(p,'working'); if(text){ a.tokens+=text.length; a.xp+=2 } }
    else if(ev.type==='tool.start'){ startBusy(p,'working',(ev.payload&&(ev.payload.tool||ev.payload.name))||'tool') }
    else if(ev.type==='message.complete'){ a.tasks++; a.xp+=5 }
    else if(ev.type==='message.start'){ /* title populated later */ }
    if(open) render()
  }
  var idleTimers={}
  function scheduleIdle(p){ clearTimeout(idleTimers[p]); idleTimers[p]=setTimeout(function(){ if(AGENTS[p]) startIdle(p) },3500) }

  function onFrame(raw){
    if(typeof raw!=='string')return
    var ev; try{ ev=JSON.parse(raw) }catch(e){ return }
    if(!ev||typeof ev.type!=='string'||!TYPES.has(ev.type))return
    var p0=ev.payload||{}, text=typeof p0.text==='string'?p0.text:''
    var p=profOf(ev)
    if(p){ feed(ev,p,text); if(ev.type==='message.start'||ev.type==='reasoning.delta') {} if(ev.type==='message.complete') scheduleIdle(p) }
    else if(ev.session_id){ var a=ensure('default'); if(ev.type==='message.delta'){ a.title=a.title||'default task'; a.tokens+=text.length } }
    // bubbles
    if(ev.type==='reasoning.delta'||ev.type==='thinking.delta'){ if(text.trim()){ state.active=true; state.tool=''; state.thinking=(state.thinking+text).slice(-MAX_T) } }
    else if(ev.type==='message.start'){ state.message=''; state.active=true; clearIdle() }
    else if(ev.type==='message.delta'){ if(text.trim()){ state.active=true; state.message=(state.message+text).slice(-MAX_M); scheduleRender() } }
    else if(ev.type==='tool.start'){ var t=p0.tool||p0.name; if(t){ state.tool=t; scheduleRender() } }
    else if(ev.type==='message.complete'||(ev.type==='streaming'&&!p0.streaming)){ state.thinking=''; state.tool=''; markIdleSoon() }
    scheduleRender()
  }

  /* ----------------------------- bubbles ------------------------------ */
  var state={ thinking:'', message:'', active:false, tool:'' }
  var root=el('div','position:fixed;right:16px;bottom:74px;z-index:99999;display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:min(92vw,380px);pointer-events:none;font-family:ui-sans-serif,system-ui,sans-serif;'); root.id='agent-bubbles-overlay'; document.documentElement.appendChild(root)
  var chatBubble=el('div','display:none;background:#fff;color:#16181d;border:1px solid rgba(0,0,0,.12);border-radius:14px 14px 2px 14px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:10px 14px;font-size:13px;line-height:1.45;white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto;max-width:340px;')
  chatBubble.appendChild(el('div','font-size:9px;font-weight:800;letter-spacing:.14em;color:#8a8f98;margin-bottom:3px;','AGENT'))
  var chatBody=el('div','color:#16181d'); chatBubble.appendChild(chatBody); root.appendChild(chatBubble)
  var thinkBubble=el('div','display:flex;align-items:center;gap:7px;background:#fff;color:#3a4049;border:1px solid rgba(0,0,0,.1);border-radius:999px;padding:6px 12px;font-size:12px;box-shadow:0 6px 18px rgba(0,0,0,.18);max-width:300px;')
  thinkBubble.appendChild(el('span','width:8px;height:8px;flex:0 0 auto;border-radius:50%;background:#3b82f6;animation:officeDot 0.9s infinite;'))
  var thinkText=el('span','overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'); thinkBubble.appendChild(thinkText); root.appendChild(thinkBubble)
  document.head.appendChild(el('style',null,'@keyframes officeDot{0%,100%{transform:scale(1)}50%{transform:scale(.7)}}'))
  var _rid=null
  function scheduleRender(){ renderBubbles(); if(!_rid)_rid=setTimeout(function(){ _rid=null; if(!state.active)renderBubbles() },200) }
  function clearIdle(){ state.active=true; renderBubbles() }
  function markIdleSoon(){ setTimeout(function(){ state.active=false; renderBubbles() },1400) }
  function renderBubbles(){ var h=state.thinking||state.tool; thinkBubble.style.display=(state.active||h)?'flex':'none'; thinkText.textContent=state.thinking?('💭 '+state.thinking):(state.tool?('🔧 '+state.tool):'thinking…'); chatBubble.style.display=state.message?'block':'none'; chatBody.textContent=state.message }

  /* ----------------------------- nav item ------------------------------ */
  function ensureNav(){
    if(open)return
    if(document.getElementById('office-nav-item'))return
    var host=null; try{ host=document.querySelector('[aria-label="Navigation"]') }catch(e){}
    if(!host){ var all=document.querySelectorAll('*'); for(var i=0;i<all.length;i++){ var e=all[i]; if(!e.children.length&&(e.textContent||'').trim()==='SESSIONS'){ host=e.closest('nav')||e.parentElement; break } } }
    if(!host)return
    var list=host.closest('[role=navigation], nav, [class*="nav"]')||host.parentElement
    var it=el('button','cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;background:transparent;border:0;color:#cbd5e1;font:600 12px ui-sans-serif;letter-spacing:.08em;text-align:left;padding:8px 12px;margin:2px 0;border-radius:6px;text-transform:uppercase;'); it.id='office-nav-item'
    it.appendChild(el('span','','🏢')); it.appendChild(el('span','','Office')); it.onclick=toggle; list.appendChild(it)
  }
  if(typeof MutationObserver!=='undefined'){ new MutationObserver(function(){ try{ ensureNav() }catch(e){} }).observe(document.body||document,{subtree:true,childList:true}) }
  setTimeout(ensureNav,1500)

  function toggle(){ open=!open; modal.style.display=open?'flex':'none'; if(open){ PROFILES.forEach(function(p){ ensure(p) }); render() } }

  /* ------------------- real socket hook + test pumps ------------------- */
  var orig=WebSocket.prototype.addEventListener
  WebSocket.prototype.addEventListener=function(type,fn,opts){ if(type==='message'){ var self=this; var w=function(e){ onFrame(e.data); return fn.call(self,e) }; return orig.call(this,type,w,opts) } return orig.apply(this,arguments) }

  window.officeFloor={ open:function(){ toggle() }, demo:function(){
    open=true; modal.style.display='flex'; PROFILES.forEach(function(p){ ensure(p) })
    ;['coder','researcher'].forEach(function(p){ var a=ensure(p); a.state='working'; a.title=p==='coder'?'Review the diff':'Inkling 2 Mini research'; goDesk(p); a.xp=210; a.tasks=8; a.tokens=4200 })
    ;['writer','sysop'].forEach(function(p){ goLobby(p); ensure(p).state='idle'; goLobby(p) })
    render()
  } }

  ensureNav(); renderBubbles(); PROFILES.forEach(ensure)
})()
