/* ── utils ──────────────────────────────────────────── */
const $=id=>document.getElementById(id);
const uid=()=>'t'+Date.now()+Math.random().toString(36).slice(2,6);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad=n=>String(n).padStart(2,'0');

/* ── data ───────────────────────────────────────────── */
const API='/api/tasks';
const LS_KEY='daybook_tasks_v1';
let tasks=[];
let tFilter='all', tStatus='all', tSort='due', tSearch='';
let editingId=null;

const CIRC=2*Math.PI*37;

/* ── localStorage ───────────────────────────────────── */
function lsLoad(){try{return JSON.parse(localStorage.getItem(LS_KEY)||'[]');}catch{return[];}}
function lsSave(){if(localStorage.getItem('daybook_locked')==='1')return;try{localStorage.setItem(LS_KEY,JSON.stringify(tasks));}catch{}}

/* ── API calls: persistent outbox (shared with planner.js), retried on failure ── */
const lockLib=import('/lib/lock.js');
const outboxLib=import('/lib/outbox.js').then(m=>m.makeOutbox(localStorage));
let flushing=null;
function enqueue(url,method,body){
  body=body&&JSON.parse(JSON.stringify(body)); // as it is now, in case the task changes again
  return outboxLib.then(outbox=>{outbox.push({url,method,body});return flush();});
}
function flush(){
  return flushing??=outboxLib.then(outbox=>outbox.alone(async()=>{
    const {outboxAction,showLockScreen}=await lockLib;
    while(outbox.size()){
      const op=outbox.first();let r;
      try{r=await fetch(op.url,{method:op.method,headers:{'Content-Type':'application/json'},body:op.body&&JSON.stringify(op.body)});}
      catch{r=null;}
      const next=outboxAction(r&&r.status);
      if(next==='locked'){showLockScreen({onUnlock:flush});return false;} // keep queued until unlocked
      if(next==='retry'){console.warn('Daybook: offline, changes queued for retry');return false;}
      outbox.shift();
      if(next==='drop')console.error('Daybook: save rejected',op,r.status);
    }
    return true;
  })).finally(()=>{flushing=null;});
}
addEventListener('online',flush);
setInterval(()=>outboxLib.then(outbox=>outbox.size()&&flush()),30000);
const apiCreate=t=>enqueue(API,'POST',t);
const apiPatch=(id,p)=>enqueue(`${API}/${id}`,'PATCH',p);
const apiDel=id=>enqueue(`${API}/${id}`,'DELETE');

/* ── init: load local first, then sync from remote ─── */
async function init(){
  const {ownerState,showLockScreen,lockWithOtherTabs,answerUnsaved}=await lockLib;
  lockWithOtherTabs();answerUnsaved(unsaved);
  if(await ownerState()==='locked')return showLockScreen();
  tasks=lsLoad();
  render();
  mobileRender();

  $('topbar-date').textContent=new Date().toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});

  if(!(await flush()))return; // unsent local changes: don't overwrite them
  try{
    const r=await fetch(API);
    if(!r.ok)throw 0;
    const remote=await r.json();
    if(remote.length>0||tasks.length===0){
      tasks=remote;
      lsSave();
      render();
      mobileRender();
    }
  }catch{}
}

/* ── helpers ────────────────────────────────────────── */
const todayMid=()=>{const d=new Date();d.setHours(0,0,0,0);return d;};
const isOv=t=>{
  if(!t.due||t.done)return false;
  return new Date(t.due+'T00:00:00')<todayMid();
};
const isTd=t=>{
  if(!t.due||t.done)return false;
  const d=new Date(t.due+'T00:00:00');
  return d.getTime()===todayMid().getTime();
};
const fmtDate=s=>{
  if(!s)return'';
  return new Date(s+'T00:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'});
};
const fmtDateFull=s=>{
  if(!s)return'';
  return new Date(s+'T00:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
};
const priRank=p=>{const n=normPri(p);return n==='high'?0:n==='medium'?1:2;}

/* ── data normalization ── */
function normCat(c){ c=(c||'other').toLowerCase().trim(); return Object.hasOwn(CAT_LBL,c)?c:'other'; }
function normPri(p){ p=(p||'medium').toLowerCase().trim(); return Object.hasOwn(PRI_LBL,p)?p:'medium'; }

const CAT_LBL={academics:'Academics',work:'Work',personal:'Personal',coding:'Coding',other:'Other'};
const PRI_LBL={high:'High priority',medium:'Medium priority',low:'Low priority'};
const PRI_SHORT={high:'High',medium:'Medium',low:'Low'};

function catLbl(c){ return CAT_LBL[normCat(c)]||'Other'; }
function priLbl(c){ return PRI_SHORT[normPri(c)]||'Medium'; }

/* ── inline SVG icons (no CDN needed) ── */
const SVG={
  check:`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  pencil:`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
  trash:`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>`,
  cal:`<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
  warn:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  star:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  clock:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l2 2"/></svg>`,
  circlecheck:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="9 12 11 14 15 10"/></svg>`,
  cat:{
    academics:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c0 2 2 3 6 3s6-1 6-3v-5"/></svg>`,
    work:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>`,
    personal:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`,
    coding:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
    other:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>`,
  }
};
function catSvg(c){ return SVG.cat[normCat(c)]||SVG.cat.other; }

/* ── shared chip builder (used by both desktop + mobile) ── */
function makeChips(t){
  const cat=normCat(t.category);
  const pri=normPri(t.priority);
  const ov=isOv(t), td=isTd(t);
  const ds=fmtDate(t.due);
  const catChip=`<span class="chip chip-cat cat-${cat}"><span class="dot"></span>${catLbl(t.category)}</span>`;
  const priChip=`<span class="chip chip-pri-${pri}">${priLbl(t.priority)}</span>`;
  const dueChip=ds?`<span class="chip ${ov?'chip-ov':td?'chip-td':'chip-due'}">${SVG.cal} ${ds}${ov?' · overdue':td?' · today':''}</span>`:'';
  return catChip+priChip+dueChip;
}

/* ── render ─────────────────────────────────────────── */
function render(){
  renderList();
  renderStats();
  renderSide();
}

function getFiltered(){
  let list=[...tasks];

  // search
  if(tSearch){
    const q=tSearch.toLowerCase();
    list=list.filter(t=>
      t.title.toLowerCase().includes(q)||
      (t.notes||'').toLowerCase().includes(q)||
      (t.category||'').toLowerCase().includes(q)
    );
  }

  // category
  if(tFilter!=='all') list=list.filter(t=>normCat(t.category)===tFilter);

  // status
  if(tStatus==='pending') list=list.filter(t=>!t.done);
  if(tStatus==='done') list=list.filter(t=>t.done);

  // sort (done always last)
  list.sort((a,b)=>{
    if(a.done!==b.done) return a.done?1:-1;
    if(tSort==='due'){
      if(!a.due&&!b.due) return 0;
      if(!a.due) return 1; if(!b.due) return -1;
      return new Date(a.due)-new Date(b.due);
    }
    if(tSort==='priority') return priRank(a.priority)-priRank(b.priority);
    return b.created-a.created;
  });

  return list;
}

function renderList(){
  const list=getFiltered();
  const pane=$('task-list');

  if(!list.length){
    const msg=tSearch||tFilter!=='all'||tStatus!=='all'
      ? 'No tasks match your filters'
      : 'No tasks yet';
    const sub=tSearch||tFilter!=='all'||tStatus!=='all'
      ? 'Try adjusting the filters above'
      : 'Add a task using the form on the left';
    pane.innerHTML=`<div class="empty">
            <div class="empty-title">${msg}</div>
      <div class="empty-sub">${sub}</div>
    </div>`;
    return;
  }

  const grp=t=>t.done?['dn','Done']:isOv(t)?['ov','Overdue']:isTd(t)?['td','Today']:t.due?['up','Upcoming']:['nd','No date'];
  const counts={};list.forEach(t=>{const k=grp(t)[0];counts[k]=(counts[k]||0)+1;});
  let lastG=null;
  pane.innerHTML=list.map((t,i)=>{
    const [gk,gl]=grp(t);
    const head=(tSort==='due'&&gk!==lastG)?`<div class="sec-head ${gk}">${gl}<span class="cnt">${counts[gk]}</span></div>`:'';
    lastG=gk;
    return head+`<div class="tc cat-${normCat(t.category)}${t.done?' done':''}" style="animation-delay:${Math.min(i,12)*.022}s" data-id="${esc(t.id)}">
      <div class="chk${t.done?' on':''}" data-action="toggle">${t.done?SVG.check:''}</div>
      <div class="tc-body">
        <div class="tc-title">${esc(t.title)}</div>
        ${t.notes?`<div class="tc-notes">${esc(t.notes)}</div>`:''}
        <div class="tc-meta">${makeChips(t)}</div>
      </div>
      <div class="tc-actions">
        <button class="tc-btn edit" data-action="edit" title="Edit">${SVG.pencil}</button>
        <button class="tc-btn del" data-action="delete" title="Delete">${SVG.trash}</button>
      </div>
    </div>`;
  }).join('');
}

$('task-list').addEventListener('click',e=>{const n=e.target.closest('.tc-notes');if(n)n.classList.toggle('open');});

function renderStats(){
  const pend=tasks.filter(t=>!t.done);
  const done=tasks.filter(t=>t.done);
  const ov=tasks.filter(isOv);
  $('st-total').textContent=tasks.length;
  $('st-pending').textContent=pend.length;
  $('st-done').textContent=done.length;
  $('st-overdue').textContent=ov.length;
}

function ringCatsHtml(){
  const byCat={};
  tasks.forEach(t=>{const c=normCat(t.category);(byCat[c]=byCat[c]||[0,0])[1]++;if(t.done)byCat[c][0]++;});
  return Object.keys(byCat).sort((a,b)=>byCat[b][1]-byCat[a][1]).map(c=>{
    const [d,n]=byCat[c];
    return `<li class="cat-${c}"><span class="dot"></span><span>${catLbl(c)}</span><span class="n">${d}/${n}</span><span class="bar"><i style="width:${Math.round(d/n*100)}%"></i></span></li>`;
  }).join('');
}

function renderSide(){
  const done=tasks.filter(t=>t.done).length;
  const total=tasks.length;
  const pct=total?Math.round(done/total*100):0;

  $('ring-pct').textContent=pct+'%';
  const offset=CIRC-(CIRC*pct/100);
  $('ring-fg').style.strokeDashoffset=offset.toFixed(1);
  $('ring-sub').textContent=done+' of '+total+' done';
  $('ring-cats').innerHTML=ringCatsHtml();

  // next up
  const pend=tasks.filter(t=>!t.done);
  const nc=$('next-card');
  const up=pend.slice().sort((a,b)=>{
    if(!a.due&&!b.due) return priRank(a.priority)-priRank(b.priority);
    if(!a.due) return 1; if(!b.due) return -1;
    return new Date(a.due)-new Date(b.due);
  })[0];
  if(up){
    const ovUp=isOv(up);
    nc.className='next-card';
    nc.innerHTML='<span class="next-icon">'+( ovUp?SVG.warn:(SVG.cat[normCat(up.category)]||SVG.cat.other) )+'</span><div><div class="next-text">'+esc(up.title)+'</div>'+(up.due?'<div class="next-date">'+fmtDateFull(up.due)+(ovUp?' · overdue':'')+'</div>':'')+'</div>';
  }else{
    nc.className='next-card empty-next';
    nc.innerHTML='<span class="next-icon">'+SVG.circlecheck+'</span><div><div class="next-text">All caught up</div></div>';
  }

  // due today
  const todayTasks=tasks.filter(t=>isTd(t));
  const dtl=$('due-today-list');
  if(!todayTasks.length){
    dtl.innerHTML='<div class="dt-none">Nothing due today</div>';
  }else{
    dtl.innerHTML=todayTasks.map(t=>`
      <div class="dt-item">
        <span class="next-icon">${SVG.cat[normCat(t.category)]||SVG.cat.other}</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.title)}</span>
      </div>`).join('');
  }

  // overdue
  const ovTasks=tasks.filter(isOv);
  const ovl=$('overdue-list');
  if(!ovTasks.length){
    ovl.innerHTML='<div class="dt-none">Nothing overdue</div>';
  }else{
    ovl.innerHTML=ovTasks.slice(0,4).map(t=>`
      <div class="od-item">
        <span class="next-icon">${SVG.warn}</span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.title)} <span style="opacity:.6;font-size:10px">${fmtDate(t.due)}</span></span>
      </div>`).join('')
    + (ovTasks.length>4?`<div class="dt-none" style="margin-top:4px">+${ovTasks.length-4} more</div>`:'');
  }
}

/* ── task list interactions ─────────────────────────── */
$('task-list').addEventListener('click',async e=>{
  const btn=e.target.closest('[data-action]');
  if(!btn) return;
  const card=e.target.closest('[data-id]');
  if(!card) return;
  const id=card.dataset.id;
  const action=btn.dataset.action;

  if(action==='toggle'){
    const t=tasks.find(x=>x.id===id); if(!t) return;
    t.done=!t.done; render(); lsSave(); mobileRender();
    apiPatch(id,{done:t.done});
  }
  else if(action==='edit'){
    openEditModal(id);
  }
  else if(action==='delete'){
    tasks=tasks.filter(x=>x.id!==id); render(); lsSave(); mobileRender();
    apiDel(id);
  }
});

/* ── add form (desktop inline) ──────────────────────── */
$('btn-add-submit').addEventListener('click', addTask);
$('f-title').addEventListener('keydown',e=>{if(e.key==='Enter') addTask();});

function addTask(){
  const title=$('f-title').value.trim();
  if(!title) return;
  const t={
    id:uid(), title,
    category:$('f-cat').value,
    priority:$('f-pri').value,
    due:$('f-due').value,
    notes:$('f-notes').value.trim(),
    done:false,
    created:Date.now()
  };
  tasks.unshift(t); render(); lsSave(); mobileRender();
  $('f-title').value=''; $('f-notes').value=''; $('f-due').value='';
  $('f-title').focus();
  apiCreate(t);
}

/* ── mobile add toggle ──────────────────────────────── */
$('mobile-add-toggle').addEventListener('click',()=>{
  const form=$('add-form');
  const toggle=$('mobile-add-toggle');
  const isOpen=form.classList.toggle('open');
  toggle.classList.toggle('open',isOpen);
  toggle.innerHTML=isOpen
    ?'<i class="ti ti-chevron-up"></i> Close'
    :'<i class="ti ti-plus"></i> Add task';
  if(isOpen) setTimeout(()=>$('f-title').focus(),50);
});

/* ── topbar add button (mobile opens modal, desktop focuses form) */
$('btn-add-open').addEventListener('click',()=>{
  if(window.innerWidth<=700){
    openAddModal();
  }else{
    $('f-title').focus();
    $('f-title').scrollIntoView({behavior:'smooth',block:'nearest'});
  }
});

/* ── filters ────────────────────────────────────────── */
document.querySelectorAll('[data-f]').forEach(b=>b.addEventListener('click',()=>{
  tFilter=b.dataset.f;
  document.querySelectorAll('[data-f]').forEach(x=>x.classList.remove('on'));
  b.classList.add('on'); renderList();
}));

document.querySelectorAll('[data-status]').forEach(b=>b.addEventListener('click',()=>{
  const val=b.dataset.status;
  if(tStatus===val){tStatus='all';b.classList.remove('on');}
  else{
    tStatus=val;
    document.querySelectorAll('[data-status]').forEach(x=>x.classList.remove('on'));
    b.classList.add('on');
  }
  renderList();
}));

document.querySelectorAll('[data-s]').forEach(b=>b.addEventListener('click',()=>{
  tSort=b.dataset.s;
  document.querySelectorAll('[data-s]').forEach(x=>x.classList.remove('on'));
  b.classList.add('on'); renderList();
}));

$('inp-search').addEventListener('input',e=>{tSearch=e.target.value; renderList();});

/* mobile search input syncs with desktop search */
$('inp-search-mobile').addEventListener('input',e=>{
  tSearch=e.target.value;
  $('inp-search').value=e.target.value;
  renderList();
});

/* ── MODAL ──────────────────────────────────────────── */
const overlay=$('overlay');

function openAddModal(){
  editingId=null;
  $('modal-title').textContent='Add a task';
  $('m-title').value=''; $('m-cat').value='academics';
  $('m-pri').value='medium'; $('m-due').value=''; $('m-notes').value='';
  $('modal-delete').style.display='none';
  overlay.classList.add('open');
  setTimeout(()=>$('m-title').focus(),50);
}

function openEditModal(id){
  const t=tasks.find(x=>x.id===id); if(!t) return;
  editingId=id;
  $('modal-title').textContent='Edit task';
  $('m-title').value=t.title;
  $('m-cat').value=t.category;
  $('m-pri').value=t.priority;
  $('m-due').value=t.due||'';
  $('m-notes').value=t.notes||'';
  $('modal-delete').style.display='';
  overlay.classList.add('open');
  setTimeout(()=>$('m-title').focus(),50);
}

function closeModal(){overlay.classList.remove('open');}

$('modal-x').addEventListener('click',closeModal);
$('modal-cancel').addEventListener('click',closeModal);
overlay.addEventListener('click',e=>{if(e.target===overlay)closeModal();});

$('modal-save').addEventListener('click',()=>{
  const title=$('m-title').value.trim(); if(!title) return;
  if(editingId){
    // Edit existing
    const t=tasks.find(x=>x.id===editingId); if(!t){closeModal();return;}
    t.title=title; t.category=$('m-cat').value;
    t.priority=$('m-pri').value; t.due=$('m-due').value;
    t.notes=$('m-notes').value.trim();
    render(); lsSave(); mobileRender(); closeModal();
    apiPatch(editingId,t);
  }else{
    // Add new (from mobile modal)
    const t={
      id:uid(), title,
      category:$('m-cat').value, priority:$('m-pri').value,
      due:$('m-due').value, notes:$('m-notes').value.trim(),
      done:false, created:Date.now()
    };
    tasks.unshift(t); render(); lsSave(); mobileRender(); closeModal();
    apiCreate(t);
  }
});

$('modal-delete').addEventListener('click',()=>{
  if(!editingId) return;
  tasks=tasks.filter(x=>x.id!==editingId);
  render(); lsSave(); mobileRender(); closeModal();
  apiDel(editingId);
});

$('m-title').addEventListener('keydown',e=>{
  if(e.key==='Enter') $('modal-save').click();
  if(e.key==='Escape') closeModal();
});

/* ── keyboard shortcuts ─────────────────────────────── */
document.addEventListener('keydown',e=>{
  if(e.key==='Escape') closeModal();
  if((e.ctrlKey||e.metaKey)&&e.key==='n'&&!e.shiftKey){
    e.preventDefault();
    if(window.innerWidth<=700) openAddModal();
    else $('f-title').focus();
  }
});

/* ════════════════════════════════════════════════════
   MOBILE JS
════════════════════════════════════════════════════ */
const isMobile=()=>window.innerWidth<=700;

let mFilter='all', mSort='due';

/* single entry point — call this after any data change */
function mobileRender(){
  renderMobileTasks();
  renderMobileStats();
}

/* ── greeting ── */
function setGreeting(){
  const g=new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});
  const el=$('m-greeting');
  if(el) el.textContent=g;
}

/* ── screen switcher ── */
function mSwitchScreen(name){
  document.querySelectorAll('.m-screen').forEach(s=>s.classList.remove('active'));
  document.querySelectorAll('.m-tab').forEach(t=>t.classList.toggle('active',t.dataset.mscreen===name));
  const target=$('m-screen-'+name);
  if(target) target.classList.add('active');
  if(name==='stats') renderMobileStats();
}

document.querySelectorAll('.m-tab').forEach(t=>{
  t.addEventListener('click',()=>mSwitchScreen(t.dataset.mscreen));
});

/* ── mobile filter chips ── */
document.querySelectorAll('[data-mf]').forEach(b=>{
  b.addEventListener('click',()=>{
    const v=b.dataset.mf;
    if(mFilter===v&&v!=='all'){
      mFilter='all';
      document.querySelectorAll('[data-mf]').forEach(x=>x.classList.remove('on'));
      document.querySelector('[data-mf="all"]').classList.add('on');
    }else{
      mFilter=v;
      document.querySelectorAll('[data-mf]').forEach(x=>x.classList.remove('on'));
      b.classList.add('on');
    }
    renderMobileTasks();
  });
});

/* ── mobile sort ── */
document.querySelectorAll('[data-ms]').forEach(b=>{
  b.addEventListener('click',()=>{
    mSort=b.dataset.ms;
    document.querySelectorAll('[data-ms]').forEach(x=>x.classList.remove('on'));
    b.classList.add('on');
    renderMobileTasks();
  });
});

/* ── search ── */
$('m-search-btn').addEventListener('click',()=>{
  const bar=$('m-search-bar');
  const hidden=bar.style.display==='none'||bar.style.display==='';
  bar.style.display=hidden?'block':'none';
  if(hidden) $('m-inp-search').focus();
  else{ $('m-inp-search').value=''; renderMobileTasks(); }
});
$('m-inp-search').addEventListener('input',()=>renderMobileTasks());

/* ── FAB ── */
$('m-fab').addEventListener('click',openAddModal);

/* ── render task list ── */
function renderMobileTasks(){
  const pane=$('m-task-list');
  if(!pane) return;

  let list=[...tasks];
  const q=($('m-inp-search')||{value:''}).value.toLowerCase();
  if(q) list=list.filter(t=>t.title.toLowerCase().includes(q)||(t.notes||'').toLowerCase().includes(q));

  if(mFilter==='academics')    list=list.filter(t=>t.category==='academics');
  else if(mFilter==='work')    list=list.filter(t=>t.category==='work');
  else if(mFilter==='personal')list=list.filter(t=>t.category==='personal');
  else if(mFilter==='coding')  list=list.filter(t=>t.category==='coding');
  else if(mFilter==='pending') list=list.filter(t=>!t.done);
  else if(mFilter==='done')    list=list.filter(t=>t.done);

  list.sort((a,b)=>{
    if(a.done!==b.done) return a.done?1:-1;
    if(mSort==='due'){
      if(!a.due&&!b.due)return 0;
      if(!a.due)return 1; if(!b.due)return-1;
      return new Date(a.due)-new Date(b.due);
    }
    if(mSort==='priority') return priRank(a.priority)-priRank(b.priority);
    return b.created-a.created;
  });

  if(!list.length){
    const isEmpty=tasks.length===0;
    pane.innerHTML=`<div class="m-empty">
            <div class="m-empty-title">${isEmpty?'No tasks yet':'No matching tasks'}</div>
      <div class="m-empty-sub">${isEmpty?'Tap the + button to add your first task':'Try a different filter'}</div>
    </div>`;
    return;
  }

  pane.innerHTML=list.map((t,i)=>{
    const cat=normCat(t.category);
    return`<div class="m-tc cat-${cat}${t.done?' done':''}" style="animation-delay:${Math.min(i,10)*.03}s">
      <div class="m-chk${t.done?' on':''}" data-ma="toggle" data-id="${esc(t.id)}">
        ${t.done?'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>':''}
      </div>
      <div class="m-tc-body">
        <div class="m-tc-title">${esc(t.title)}</div>
        ${t.notes?`<div class="m-tc-notes">${esc(t.notes)}</div>`:''}
        <div class="m-tc-meta">${makeChips(t)}</div>
      </div>
      <button class="m-tc-edit" data-ma="edit" data-id="${esc(t.id)}">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
      </button>
    </div>`;
  }).join('');
}

/* ── mobile task interactions ── */
$('m-task-list').addEventListener('click',async e=>{
  const btn=e.target.closest('[data-ma]');
  if(!btn) return;
  const id=btn.dataset.id, a=btn.dataset.ma;
  if(a==='toggle'){
    const t=tasks.find(x=>x.id===id); if(!t) return;
    t.done=!t.done;
    lsSave(); mobileRender(); render();
    apiPatch(id,{done:t.done});
  }else if(a==='edit'){
    openEditModal(id);
  }
});

/* ── render stats screen ── */
function renderMobileStats(){
  const pend=tasks.filter(t=>!t.done);
  const done=tasks.filter(t=>t.done);
  const ov=tasks.filter(isOv);
  const td=tasks.filter(isTd);
  const pct=tasks.length?Math.round(done.length/tasks.length*100):0;

  const set=(id,v)=>{const el=$(id);if(el)el.textContent=v;};
  set('m-st-total',tasks.length);
  set('m-st-pending',pend.length);
  set('m-st-done',done.length);
  set('m-st-overdue',ov.length);
  set('m-pct',pct+'%');
  set('m-ring-sub',done.length+' of '+tasks.length+' done');
  const mfg=$('m-ring-fg'); if(mfg) mfg.style.strokeDashoffset=(CIRC-CIRC*pct/100).toFixed(1);
  const mcats=$('m-ring-cats'); if(mcats) mcats.innerHTML=ringCatsHtml();

  /* next up */
  const nextEl=$('m-next-list');
  if(nextEl){
    const up=pend.slice().sort((a,b)=>{
      if(!a.due&&!b.due) return priRank(a.priority)-priRank(b.priority);
      if(!a.due)return 1; if(!b.due)return-1;
      return new Date(a.due)-new Date(b.due);
    })[0];

  nextEl.innerHTML=up
    ?`<div class="m-info-row next-row">
        <span class="m-info-icon">${isOv(up)?SVG.warn:SVG.cat[normCat(up.category)]||SVG.cat.other}</span>
        <div class="m-row-text">
          <div class="m-row-title">${esc(up.title)}</div>
          ${up.due?`<div class="m-row-date">${fmtDateFull(up.due)}${isOv(up)?' · overdue':''}</div>`:''}
        </div>
      </div>`
    :`<div class="m-info-row empty-row"><span class="m-info-icon">${SVG.circlecheck}</span> All caught up</div>`;
  }

  /* due today */
  const todEl=$('m-today-list');
  if(todEl){
    todEl.innerHTML=!td.length
      ?`<div class="m-info-row empty-row"><span class="m-info-icon">${SVG.circlecheck}</span> Nothing due today</div>`
      :td.map(t=>`<div class="m-info-row today-row">
          <span class="m-info-icon">${SVG.cat[normCat(t.category)]||SVG.cat.other}</span>
          <div class="m-row-text"><div class="m-row-title">${esc(t.title)}</div></div>
        </div>`).join('');
  }

  /* overdue */
  const ovEl=$('m-overdue-list');
  if(ovEl){
    ovEl.innerHTML=!ov.length
      ?`<div class="m-info-row empty-row"><span class="m-info-icon">${SVG.circlecheck}</span> Nothing overdue</div>`
      :ov.slice(0,5).map(t=>`<div class="m-info-row ov-row">
          <span class="m-info-icon">${SVG.clock}</span>
          <div class="m-row-text">
            <div class="m-row-title">${esc(t.title)}</div>
            ${t.due?`<div class="m-row-date">${fmtDateFull(t.due)}</div>`:''}
          </div>
        </div>`).join('')
        +(ov.length>5?`<div class="m-info-row empty-row">+${ov.length-5} more</div>`:'');
  }
}

/* ── start ──────────────────────────────────────────── */
setGreeting();
// Typed but not saved: the add form, or an open task window
function unsaved(){
  if($('f-title').value.trim()||$('f-notes').value.trim())return true;
  const t=tasks.find(x=>x.id===editingId);
  return overlay.classList.contains('open')&&($('m-title').value!==(t?.title||'')||$('m-notes').value!==(t?.notes||''));
}
const lockMsg=m=>{const el=$('lock-msg');el.textContent=m;el.hidden=false;setTimeout(()=>{el.hidden=true;},4000);};
$('b-password').onclick=$('m-password').onclick=async()=>{
  const [{showChangePassword},{showLockScreen}]=await Promise.all([import('/lib/change-password.js'),lockLib]);
  showChangePassword({notify:lockMsg,onLocked:()=>showLockScreen({onUnlock:flush})});
};
$('b-lock').onclick=$('m-lock').onclick=async()=>{
  const {lockNow}=await lockLib,outbox=await outboxLib;
  lockNow({flush,pending:outbox.size,unsaved,notify:lockMsg});
};
init();
