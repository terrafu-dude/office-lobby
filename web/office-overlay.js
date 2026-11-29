/**
 * office-lobby — :9120 web-dashboard overlay (gameified 2D-sprite edition).
 *
 * Vanilla (no deps) script served by the gateway and injected into the
 * dashboard index.html. Hooks the app's OWN gateway WebSocket (reuses its
 * auth — never handles credentials) and adds:
 *
 *  1. agent BUBBLES — small 💭 reasoning pill + bigger AGENT reply bubble.
 *  2. OFFICE — a 🏢 nav item + floating button that open a full-screen,
 *     game-style view of every profile using AI concept art:
 *       - office-scene.png  as the room
 *       - agent-sprite-sheet.png 2D sprites per profile (working/idle pose)
 *       - desk.png / lobby-lounge.png furniture
 *     Active profiles sit at their desks (with live thought + reply);
 *     idle ones wait in the lobby. Roster from /api/status.
 */
(function () {
  'use strict'
  var TYPES = new Set(['reasoning.delta','thinking.delta','message.delta','tool.start','message.start','message.complete','streaming'])
  var MAX_T = 240, MAX_M = 700
  var state = { thinking:'', message:'', active:false, tool:'' }
  var OFFICE = { open:false, profiles:[], active:{}, thinks:{}, says:{} }
  var ASSET = '/office-assets/'

  function el(tag, style, text){ var e=document.createElement(tag); if(style)e.style.cssText=style; if(text!=null)e.textContent=text; return e }

  // agent sprite from the 4x3 sheet: row r (1-4), col c (1-3)
  function agentSprite(r,c,px){
    return el('div','width:'+(px||64)+'px;height:'+(px||64)+'px;background-image:url('+ASSET+'agent-sprite-sheet.png);'+
      'background-size:300% 400%;background-position:'+((c-1)*50)+'% '+((r-1)*33.333)+'%;'+
      'image-rendering:pixelated;background-repeat:no-repeat;filter:drop-shadow(0 3px 4px rgba(0,0,0,.4));')
  }

  // ============ bubbles ============
  var root=el('div','position:fixed;right:16px;bottom:74px;z-index:99999;display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:min(92vw,380px);pointer-events:none;font-family:ui-sans-serif,system-ui,sans-serif;')
  root.id='agent-bubbles-overlay'; document.documentElement.appendChild(root)
  var chatBubble=el('div','display:none;background:#fff;color:#16181d;border:1px solid rgba(0,0,0,.12);border-radius:14px 14px 2px 14px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:10px 14px;font-size:13px;line-height:1.45;white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto;max-width:340px;')
  chatBubble.appendChild(el('div','font-size:9px;font-weight:800;letter-spacing:.14em;color:#8a8f98;margin-bottom:3px;','AGENT'))
  var chatBody=el('div','color:#16181d'); chatBubble.appendChild(chatBody); root.appendChild(chatBubble)
  var thinkBubble=el('div','display:flex;align-items:center;gap:7px;background:#fff;color:#3a4049;border:1px solid rgba(0,0,0,.1);border-radius:999px;padding:6px 12px;font-size:12px;box-shadow:0 6px 18px rgba(0,0,0,.18);max-width:300px;')
  thinkBubble.appendChild(el('span','width:8px;height:8px;flex:0 0 auto;border-radius:50%;background:#3b82f6;animation:officeDot 0.9s infinite;'))
  var thinkText=el('span','overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'); thinkBubble.appendChild(thinkText); root.appendChild(thinkBubble)
  document.head.appendChild(el('style',null,'@keyframes officeDot{0%,100%{transform:scale(1)}50%{transform:scale(.7)}}@keyframes officePulse{0%,100%{opacity:1}50%{opacity:.4}}@keyframes officeBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}'))

  // ============ office: button + modal ============
  var officeBtn=el('button','position:fixed;right:16px;bottom:16px;z-index:100000;pointer-events:auto;cursor:pointer;background:#16181d;color:#fff;border:1px solid rgba(255,255,255,.24);border-radius:999px;padding:7px 13px;font-size:12px;font-weight:700;box-shadow:0 6px 18px rgba(0,0,0,.34);','🏢 Office')
  officeBtn.onclick=toggleOffice; document.documentElement.appendChild(officeBtn)

  var modal=el('div','position:fixed;inset:0;z-index:100010;display:none;flex-direction:column;color:#e6e8ee;overflow:auto;font-family:ui-sans-serif,system-ui,sans-serif;background:linear-gradient(rgba(8,10,14,.86),rgba(8,10,14,.94)),url('+ASSET+'office-scene.png) center/cover fixed;')
  var modalHead=el('div','display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:20px 24px 4px;')
  modalHead.appendChild(el('h2','font-size:24px;font-weight:900;margin:0;color:#fff;text-shadow:0 2px 10px rgba(0,0,0,.6);','Agent Office'))
  var closeBtn=el('button','cursor:pointer;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:8px;padding:4px 12px;font-size:13px;','✕ Close')
  closeBtn.onclick=toggleOffice; modalHead.appendChild(closeBtn)
  var modalBody=el('div','padding:8px 24px 30px;'); modal.appendChild(modalHead); modal.appendChild(modalBody)
  document.documentElement.appendChild(modal)

  function toggleOffice(){
    OFFICE.open=!OFFICE.open; modal.style.display=OFFICE.open?'flex':'none'
    if(OFFICE.open){ loadProfiles(); renderOffice() }
  }
  function loadProfiles(){
    if(!OFFICE.profiles.length){ try{ var tok=window.__HERMES_SESSION_TOKEN__||''
      fetch('/api/status?profile=default',{ headers: tok?{'Authorization':'Bearer '+tok,'X-Hermes-Session-Token':tok}:{}, credentials:'include'})
        .then(r=>r.json()).then(d=>{ var p=d&&(d.profiles||d.profile_list); if(Array.isArray(p)&&p.length){ OFFICE.profiles=p.slice(); renderOffice() } }).catch(()=>{}) }catch(e){} }
    else renderOffice()
  }
  function deskCard(n){
    var c=el('div','position:relative;width:240px;border-radius:12px;overflow:hidden;border:1px solid rgba(80,140,255,.6);box-shadow:0 14px 34px rgba(0,0,0,.45);background:#0c1116;')
    c.appendChild(el('div','height:120px;background:url('+ASSET+'desk.png) center/cover;'))
    var spriteWrap=el('div','position:relative;height:76px;display:flex;justify-content:flex-end;align-items:flex-end;margin-top:-46px;padding:0 14px;')
    var sp=agentSprite(3,1,72); sp.style.animation='officeBob 1.6s infinite'; sp.style.marginBottom='-14px'
    spriteWrap.appendChild(sp); c.appendChild(spriteWrap)
    var body=el('div','padding:6px 14px 14px;')
    var head=el('div','display:flex;align-items:center;gap:8px;')
    head.appendChild(el('span','width:9px;height:9px;border-radius:50%;background:#3b82f6;animation:officePulse 1s infinite;'))
    head.appendChild(el('span','font-weight:900;font-size:14px;color:#fff;',n))
    body.appendChild(head)
    body.appendChild(el('div','font-size:11px;color:#4c9dff;margin:3px 0 7px;','● working · at desk'))
    body.appendChild(el('div','border-radius:8px;background:rgba(0,0,0,.5);border:1px solid rgba(255,255,255,.1);padding:7px 8px;font-size:12px;color:#9aa5b1;margin-bottom:8px;', OFFICE.thinks[n]?('💭 '+OFFICE.thinks[n]):'…'))
    if(OFFICE.says[n]){ var say=el('div','border-radius:12px 12px 2px 12px;background:#fff;color:#16181d;padding:8px 10px;font-size:12px;white-space:pre-wrap;word-break:break-word;margin-left:auto;max-width:90%;')
      say.appendChild(el('div','font-size:9px;font-weight:800;color:#8a8f98;margin-bottom:2px;','AGENT')); say.appendChild(el('div','',OFFICE.says[n])); body.appendChild(say) }
    c.appendChild(body); return c
  }
  function lobbyCard(n){
    var c=el('div','position:relative;width:150px;border-radius:12px;overflow:hidden;border:1px solid rgba(255,255,255,.14);box-shadow:0 10px 24px rgba(0,0,0,.4);background:#0c1014;')
    c.appendChild(el('div','height:72px;background:url('+ASSET+'lobby-lounge.png) center/cover;opacity:.9;'))
    var spWrap=el('div','display:flex;justify-content:center;height:58px;align-items:flex-end;margin-top:-30px;')
    var sp=agentSprite(1,1,58); sp.style.animation='officeBob 2.4s infinite'; sp.style.marginBottom='-10px'
    spWrap.appendChild(sp); c.appendChild(spWrap)
    c.appendChild(el('div','text-align:center;padding:2px 6px 12px;'))
    var name=el('div','font-weight:800;font-size:14px;color:#e8ecf1;',n); c.appendChild(name)
    c.appendChild(el('div','font-size:10px;color:#7a8494;margin-top:2px;text-align:center;','in the lobby · idle'))
    return c
  }
  function renderOffice(){
    if(!OFFICE.open) return
    var active=OFFICE.profiles.filter(n=>OFFICE.active[n]), lobby=OFFICE.profiles.filter(n=>!OFFICE.active[n])
    var wrap=el('div','display:flex;flex-direction:column;gap:22px;')
    wrap.appendChild(el('div','font-size:13px;color:#cbd5e1;',OFFICE.profiles.length+' agents · '+active.length+' at their desks · '+lobby.length+' in the lobby'))
    if(active.length){ var aWrap=el('div','');
      aWrap.appendChild(el('div','font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.14em;color:#4c9dff;margin-bottom:10px;','At their desks — '+active.length))
      var ag=el('div','display:flex;flex-wrap:wrap;gap:16px;'); active.forEach(n=>ag.appendChild(deskCard(n))); aWrap.appendChild(ag); wrap.appendChild(aWrap) }
    if(lobby.length){ var lWrap=el('div','');
      lWrap.appendChild(el('div','font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.14em;color:#9aa5b1;margin-bottom:10px;','In the lobby — '+lobby.length))
      var lg=el('div','display:flex;flex-wrap:wrap;gap:14px;'); lobby.forEach(n=>lg.appendChild(lobbyCard(n))); lWrap.appendChild(lg); wrap.appendChild(lWrap) }
    modalBody.replaceChildren(wrap)
  }

  // ============ sidebar nav item ("like other plugins") ============
  var NAV_GLYPH='🏢'
  function ensureNavItem(){
    if(OFFICE.open) return
    var existing=document.getElementById('office-nav-item'); if(existing) return
    var host=null
    try{ host=document.querySelector('[aria-label="Navigation"], [aria-label="Open navigation"]') }catch(e){}
    // fallback: find the element containing a known nav label (SESSIONS), climb to a list-like parent
    if(!host){ var all=document.querySelectorAll('*'); for(var i=0;i<all.length;i++){ var e=all[i]; if(!e.children.length&&(e.textContent||'').trim()==='SESSIONS'){ host=e.closest('nav')||e.parentElement; break } } }
    if(!host) return
    // try to insert into a nav list container
    var navList=host.closest('[role=navigation], nav, [class*="nav"]')||host.parentElement
    var item=el('button','cursor:pointer;display:flex;align-items:center;gap:8px;width:100%;background:transparent;border:0;color:#cbd5e1;font:600 12px ui-sans-serif;letter-spacing:.08em;text-align:left;padding:8px 12px;margin:2px 0;border-radius:6px;text-transform:uppercase;')
    item.id='office-nav-item'; item.appendChild(el('span','',NAV_GLYPH)); item.appendChild(el('span','', 'Office'))
    item.onclick=function(){ toggleOffice() }
    navList.appendChild(item)
  }
  // re-ensure the nav item on DOM churn (React re-renders can wipe it)
  if(typeof MutationObserver!=='undefined'){ new MutationObserver(function(){ try{ ensureNavItem() }catch(e){} }).observe(document.body||document,{subtree:true,childList:true}) }
  setTimeout(ensureNavItem,1500)

  // ============ shared event handling ============
  function officeProfile(ev){ var p=(ev&&ev.payload&&ev.payload.profile)||(ev&&ev.profile)||(ev&&ev.session_profile); return typeof p==='string'&&p?p:(OFFICE.profiles[0]||'') }
  function officeTrack(ev,p,text){
    if(!p)return
    if(ev.type==='reasoning.delta'||ev.type==='thinking.delta'){ OFFICE.active[p]=true; OFFICE.thinks[p]=(OFFICE.thinks[p]||'')+text+' ' }
    else if(ev.type==='message.delta'){ OFFICE.active[p]=true; OFFICE.says[p]=(OFFICE.says[p]||'')+text }
    else if(ev.type==='tool.start'){ OFFICE.active[p]=true; OFFICE.thinks[p]='tool '+((ev.payload&&(ev.payload.tool||ev.payload.name))||'…') }
    if(OFFICE.open) renderOffice()
  }
  function handleFrame(raw){
    if(typeof raw!=='string')return
    var ev; try{ ev=JSON.parse(raw) }catch(e){ return }
    if(!ev||typeof ev.type!=='string'||!TYPES.has(ev.type))return
    var p0=ev.payload||{}, text=typeof p0.text==='string'?p0.text:''
    if(text.trim()) officeTrack(ev,officeProfile(ev),text)
    if(ev.type==='reasoning.delta'||ev.type==='thinking.delta'){ if(text.trim()){ state.active=true; state.tool=''; state.thinking=(state.thinking+text).slice(-MAX_T) } }
    else if(ev.type==='message.start'){ state.message=''; state.active=true; clearIdle() }
    else if(ev.type==='message.delta'){ if(text.trim()){ state.active=true; state.message=(state.message+text).slice(-MAX_M); scheduleRender() } }
    else if(ev.type==='tool.start'){ var t=p0.tool||p0.name; if(t){ state.tool=t; scheduleRender() } }
    else if(ev.type==='message.complete'||(ev.type==='streaming'&&!p0.streaming)){ state.thinking=''; state.tool=''; markIdleSoon() }
    scheduleRender()
  }
  var _rid=null
  function scheduleRender(){ render(); if(!_rid)_rid=setTimeout(function(){ _rid=null; if(!state.active)render() },200) }
  function clearIdle(){ state.active=true; render() }
  function markIdleSoon(){ setTimeout(function(){ state.active=false; render() },1400) }
  function render(){
    var hasThink=state.thinking||state.tool
    thinkBubble.style.display=(state.active||hasThink)?'flex':'none'
    thinkText.textContent=state.thinking?('💭 '+state.thinking):(state.tool?('🔧 '+state.tool):'thinking…')
    chatBubble.style.display=state.message?'block':'none'; chatBody.textContent=state.message
  }

  // Hook the app's existing gateway WebSocket (reuses its auth ticket/token).
  var origAdd=WebSocket.prototype.addEventListener
  WebSocket.prototype.addEventListener=function(type,fn,opts){ if(type==='message'){ var self=this; var w=function(e){ handleFrame(e.data); return fn.call(self,e) }; return origAdd.call(this,type,w,opts) } return origAdd.apply(this,arguments) }

  // Test pumps.
  window.__officeOpen=function(){ OFFICE.open=true; modal.style.display='flex'; loadProfiles() }
  window.__officeDemo=function(roster){ OFFICE.open=true; modal.style.display='flex'; OFFICE.profiles=Array.isArray(roster)&&roster.length?roster:OFFICE.profiles
    OFFICE.thinks.coder='Review the diff, check for syntax, then run the tests…'; OFFICE.says.coder='I reviewed the change and it builds clean. Approving.'
    OFFICE.thinks.researcher='Looking up Inkling 2 Mini specs to cite…'; OFFICE.says.researcher='Full LLM t/s ~29 on the Strix Halo; DSpark does not batch.'
    ;['coder','researcher'].forEach(function(n){ if(OFFICE.profiles.indexOf(n)>=0) OFFICE.active[n]=true }); renderOffice() }

  ensureNavItem(); render()
})()
