import {FIXED_DT, getParts, simulate, sampleAt} from './physics.js';
import {createAudio} from './audio.js';
import {createLogger, readSaved, save} from './logger.js';
import {createCoop} from './coop.js';
import {drawScene} from './scene.js';

const $ = id => document.getElementById(id);
const meta = await (await fetch('assets/parts_meta.json')).json();
const assets = {bg_lab:'bg_lab'};
for (const name of ['prof_idle','prof_snack','prof_kick','prof_duck']) assets[name] = name;
for (const name of [...Object.keys(meta.parts),'notch_scratch']) assets[name] = 'parts/' + name;
const images = {};
await Promise.all(Object.entries(assets).map(async ([key,path]) => {
  const img = new Image();
  img.src = 'assets/' + path + '.png';
  await img.decode();
  images[key] = img;
}));

const benchKey = 'lab.bench.v1', prefsKey = 'lab.preferences.v1';
const stored = readSaved(benchKey);
const prefs = {muted:false, speech:false, pipe:false, ...readSaved(prefsKey)};
const logger = createLogger(), sound = createAudio(prefs.muted);
const results = ['bell','high_shelf','side_bin','slider_rail'];
const clamp = (x,a,b) => Math.min(b,Math.max(a,x));
const same = (a,b) => a && b && a.r === b.r && a.s === b.s;
const home = meta.professor;
const bench = {
  r:1, s:0, broken:true, lastResult:null, lastTrial:null, priorTrial:null,
  undo:null, edited:false, lastAxis:'none', scratches:{ramp:null,slider:null},
  stats:Object.fromEntries(results.map(k=>[k,0])), combinations:{}, trail:true,
  ...stored?.bench
};
let mode = stored?.exited ? 'exited' : 'solo';
let now = 0, accumulator = 0, manual = false;
let autoAt = stored?.introduced ? Infinity : .4;
let introduced = Boolean(stored?.introduced), hintAt = Infinity, hintDone = introduced;
let running = false, active = null, elapsed = 0, eventIndex = 0, previous = null;
let branch = null, branchAt = Infinity, reactAt = Infinity, reaction = null;
let parts, demo = false, lastSwitch = -Infinity, hover = null, drag = null;
let displayScale = 1;
let professor = atHome(), hintAngle = 0;
let effects = {}, panelOpen = false;
const ctx = $('bench').getContext('2d');
const memo = new Map();
function trial(r,s,broken = false) {
  const key = [r,s,broken].join('/');
  if (!memo.has(key)) memo.set(key,simulate(meta,r,s,{broken}));
  return memo.get(key);
}
function replay(ref) {return ref ? trial(ref.r, ref.s, ref.broken) : null;}
function config() {return {r:bench.r, s:bench.s};}
function atHome() {return {x:home.x,y:home.y,pose:'prof_idle',action:'idle',stool:false};}

function persist() {
  const display = active ? {r:active.ramp_index,s:active.slider_index,broken:demo,elapsed,running,
    prev:previous && {r:previous.ramp_index,s:previous.slider_index,broken:previous.outcome==='jam'}} : null;
  save(benchKey, {version:1,bench,introduced,display,exited:mode==='exited'});
}
function refreshParts() {
  parts = getParts(meta,bench.r,bench.s,{broken:bench.broken});
  for (const [id,p] of [['ramp',parts.ramp_hinge_lever],['slider',parts.slider_knob]]) {
    const b = p.input_rect;
    const width = Math.max(b.width,48.02/displayScale), height = Math.max(b.height,48.02/displayScale);
    Object.assign($(id).style,{left:(b.x+(b.width-width)/2)+'px',top:(b.y+(b.height-height)/2)+'px',
      width:width+'px',height:height+'px'});
    $(id).setAttribute('aria-label',(id==='ramp'?'경사판 레버':'받침 노브') + ' ' + (bench[id==='ramp'?'r':'s']+1) + '번째 홈');
  }
}
function divergence(a,b) {
  if (!a || !b || a===b) return null;
  for (const [t,x,y] of b.samples) {
    const prev = sampleAt(a,t);
    const separation = Math.hypot(x-prev.x,y-prev.y);
    if (separation >= 10) return {t,point:[x,y],previousPoint:[prev.x,prev.y],separation};
  }
  return null;
}
function restoreDisplay(view) {
  if (!view) return;
  autoAt = Infinity;
  active = replay(view); previous = replay(view.prev);
  demo = !!view.broken; elapsed = view.elapsed; running = view.running;
  eventIndex = active.events.filter(e=>e.t<=elapsed+1e-8).length;
  branch = divergence(previous,active);
  if (branch && elapsed >= branch.t) branchAt = -1;
}
refreshParts();
restoreDisplay(stored?.display);

const coop = createCoop({root:$('coop'),images,meta,audio:name=>sound.play(name),
  log:(type,detail)=>logger.log(type,detail),onReturn:leaveCoop,
  getEligible:() => {
    const ref = bench.lastTrial;
    if (!ref || !same(ref,config()) || running || !['bell','side_bin','high_shelf'].includes(ref.outcome)) return null;
    return {rampIdx:ref.r,sliderIdx:ref.s,outcome:ref.outcome};
  }
});
function panel(open) {
  panelOpen = open;
  $('fac').hidden = !open;
  $('gear').setAttribute('aria-expanded',String(open));
  $('solo').inert = open;
  if (open) sound.play('roll_stop'); else resumeRolling();
  if (open) $('fac-close').focus(); else if (mode==='solo') $('gear').focus();
}
function showMode() {
  $('solo').hidden = mode !== 'solo';
  $('coop').hidden = mode !== 'coop';
  $('exited').hidden = mode !== 'exited';
}
function leaveCoop() {
  coop.leave(); mode = 'solo'; showMode(); sync(); resumeRolling(); $('pipe').focus();
}
function resumeRolling() {
  if (!running || !active) return;
  const last = active.events[eventIndex-1];
  if (!last || last.type==='contact' && last.target==='ramp') sound.play('roll');
}
function resetActor() {
  professor = atHome(); hintAngle = 0; reaction = null; reactAt = Infinity;
}
function engage(event) {
  if (event.type === 'pointerdown' && $('gear').contains(event.target)) return;
  logger.activity(); sound.unlock();
  if (mode==='solo') {
    hintAt = Infinity; hintDone = true;
    if (reaction?.type==='hint') resetActor();
  }
}
document.addEventListener('pointerdown',engage,true);
document.addEventListener('keydown',engage,true);
document.addEventListener('input',()=>logger.activity(),true);
function sync() {
  const img = $('run').querySelector('img'), playLabel = running ? '멈춤' : '굴리기';
  $('run').querySelector('span').textContent = playLabel;
  const icon = 'assets/ui/icon_' + (running?'stop':'play') + '.png';
  if (img.getAttribute('src')!==icon) img.src=icon;
  $('trail').setAttribute('aria-pressed',String(bench.trail));
  $('pipe').hidden = !prefs.pipe;
  for (const [id,value] of [['pair-toggle',prefs.pipe],['mute',!prefs.muted],['speech',prefs.speech]]) {
    $(id).setAttribute('aria-pressed',String(value));
    $(id).querySelector('b').textContent = id==='pair-toggle' ? (value?'열림':'닫힘') : (value?'켜짐':'꺼짐');
  }
  $('idle-status').textContent = '대기(30s): ' + logger.count;
}
function start(isDemo = false) {
  if (!isDemo) {
    introduced = true; autoAt = Infinity;
    bench.broken = false; refreshParts();
  }
  resetActor(); effects = {};
  previous = bench.lastTrial ? replay(bench.lastTrial) : demo ? active : null;
  active = trial(bench.r,bench.s,isDemo);
  branch = divergence(previous,active);
  branchAt = Infinity; elapsed = 0; eventIndex = 0; demo = isDemo;
  running = true; lastSwitch = now;
  sound.play('roll');
  sync(); persist();
}
function stop() {
  running = false; lastSwitch = now;
  sound.play('roll_stop'); resetActor(); sync(); persist();
}
function finish() {
  running = false;
  bench.lastResult = active.outcome;
  sound.play('roll_stop');
  if (demo) introduced = true;
  else {
    const {r,s} = config(), prior = bench.lastTrial;
    const axes = [];
    if (prior && r !== prior.r) axes.push('ramp');
    if (prior && s !== prior.s) axes.push('slider');
    const axis = axes.length > 1 ? bench.lastAxis : axes[0] || 'none';
    bench.stats[active.outcome]++;
    const key = 'r'+r+'s'+s;
    bench.combinations[key] = (bench.combinations[key] || 0)+1;
    logger.log('attempt',{r,s,result:active.outcome,changedAxis:axis,changedAxes:axes,diverged:!!branch});
    bench.priorTrial = prior;
    bench.lastTrial = {r,s,outcome:active.outcome};
    bench.edited = false;
  }
  reactAt = now+.5;
  sync(); persist();
}
function dispatch(e) {
  if (e.type==='release') {sound.play('roll_stop'); return;}
  if (e.target==='ramp') {sound.play(demo?'knob':'roll');return;}
  if (e.type !== 'impact') return;
  effects[e.target] = now;
  sound.play(e.target==='slider_block' || e.target==='slider_rail' ? 'bounce' : e.target);
}
function edit(axis,value) {
  if (mode!=='solo' || panelOpen) return;
  const key = axis==='ramp'?'r':'s';
  if (bench[key]===value) return;
  if (running) stop();
  resetActor();
  if (!bench.edited) bench.undo = config();
  bench.edited = true;
  bench.scratches[axis] = value === bench.undo[key] ? null : bench.undo[key];
  bench[key] = value; bench.lastAxis = axis;
  bench.broken = false; introduced = true; autoAt = Infinity;
  sound.play(axis==='ramp'?'lever':'knob');
  refreshParts(); persist(); render();
}
function undo() {
  if (!bench.undo) return;
  if (running) stop();
  resetActor();
  const old = config(), restore = bench.undo;
  for (const [axis,key] of [['ramp','r'],['slider','s']]) {
    if (bench[key] !== restore[key]) bench.scratches[axis] = bench[key];
  }
  Object.assign(bench,restore,{undo:old,edited:false,broken:false,lastAxis:old.r!==restore.r?'ramp':'slider'});
  logger.log('undo',{from:old,to:restore});
  refreshParts(); sync(); persist(); render();
}
for (const axis of ['ramp','slider']) {
  const button = $(axis), key = axis==='ramp'?'r':'s';
  button.onpointerenter = () => {hover = axis; render();};
  button.onpointerleave = () => {hover = null; render();};
  button.onpointerdown = e => {
    if (e.button!==0) return;
    const scale = $('frame').getBoundingClientRect().width/1280;
    drag = {axis,id:e.pointerId,start:e.clientX,idx:bench[key],moved:false,scale};
    button.setPointerCapture(e.pointerId);
  };
  button.onpointermove = e => {
    if (!drag || drag.axis!==axis || drag.id!==e.pointerId) return;
    const dx = (e.clientX - drag.start)/drag.scale;
    if (Math.abs(dx)>6) drag.moved = true;
    if (drag.moved) {
      logger.activity();
      edit(axis,clamp(drag.idx + Math.round(dx/(axis==='ramp'?-69:100)),0,2));
    }
  };
  button.onpointerup = e => {
    if (!drag || drag.id!==e.pointerId) return;
    if (!drag.moved) edit(axis,(bench[key]+1)%3);
    drag = null;
  };
  button.onpointercancel = () => {drag = null;};
  button.onclick = e => {if (e.detail===0) edit(axis,(bench[key]+1)%3);};
  button.onkeydown = e => {
    if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const dir = (e.key==='ArrowRight'?1:-1)*(axis==='ramp'?-1:1);
    edit(axis,clamp(bench[key]+dir,0,2));
  };
}
$('run').onclick = () => {
  if (now-lastSwitch < .4-1e-8) return;
  if (running) stop(); else start();
  render();
};
$('undo').onclick = undo;
$('trail').onclick = () => {
  bench.trail = !bench.trail; logger.log('trail_toggle',{enabled:bench.trail}); sync(); persist(); render();
};
const gear = $('gear');
let gearTimer, gearPointer = null;
function cancelGearHold() {
  clearTimeout(gearTimer);
  gearPointer = null;
}
function openTeacherTools() {
  cancelGearHold();
  if (mode !== 'solo' || panelOpen) return;
  logger.activity();
  panel(true);
  sync();
}
gear.onpointerdown = e => {
  if (!e.isPrimary || e.button !== 0) return;
  cancelGearHold();
  gearPointer = e.pointerId;
  gear.setPointerCapture(e.pointerId);
  gearTimer = setTimeout(openTeacherTools, 2000);
};
gear.onpointermove = e => {
  if (e.pointerId !== gearPointer) return;
  const box = gear.getBoundingClientRect();
  if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) cancelGearHold();
};
for (const event of ['pointerup','pointercancel','lostpointercapture']) {
  gear.addEventListener(event, e => {if (e.pointerId === gearPointer) cancelGearHold();});
}
gear.oncontextmenu = e => e.preventDefault();
window.addEventListener('blur', cancelGearHold);
document.addEventListener('visibilitychange', () => {if (document.hidden) cancelGearHold();});
$('fac-close').onclick = () => panel(false);
$('export-log').onclick = () => logger.download();
for (const button of document.querySelectorAll('.tags button')) {
  button.onclick = () => {
    const code = button.textContent;
    logger.recordMemo(code,button.title);
    $('tag-status').textContent = '메모: ' + code + ' 저장';
  };
}
for (const [id,pref] of [['pair-toggle','pipe'],['mute','muted'],['speech','speech']]) {
  $(id).onclick = () => {
    prefs[pref] = !prefs[pref];
    if (pref==='muted') sound.setMuted(prefs.muted);
    save(prefsKey,prefs); sync(); render();
    if (pref==='pipe' && prefs.pipe) {panel(false);$('pipe').focus();}
  };
}
$('pipe').onclick = () => {
  if (!prefs.pipe) return;
  sound.play('roll_stop'); mode = 'coop'; showMode(); coop.enter(); render();
};
$('door').onclick = () => {
  mode = 'exited'; sound.play('roll_stop'); logger.log('exit_door',config());
  showMode(); persist(); $('resume').focus();
};
$('resume').onclick = () => {
  mode = 'solo'; showMode(); persist(); sync(); resumeRolling(); render(); $('run').focus();
};
window.addEventListener('pagehide',() => {if (mode!=='coop') persist();});
document.addEventListener('keydown',e=>{
  if (mode === 'solo' && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && (e.code === 'KeyM' || e.key.toLowerCase() === 'm')) {
    e.preventDefault();
    if (!e.repeat) openTeacherTools();
  }
  if (e.key==='Escape' && panelOpen) panel(false);
});
function pointOnLever() {
  const b = parts.ramp_hinge_lever.input_rect;
  return [b.x+b.width/2,b.y+b.height/2];
}
function actorStep() {
  if (now >= reactAt-1e-9) {
    reactAt = Infinity;
    const type = {bell:'snack',high_shelf:'duck',side_bin:'duck'}[active.outcome] || 'kick';
    reaction = {type,start:now};
    if (type==='snack' || type==='duck') sound.play(type==='snack'?'snack':'grumble');
  }
  if (!reaction && !hintDone && now>=hintAt) {
    hintDone = true; reaction = {type:'hint',start:now};
  }
  if (!reaction) return;
  const {type,start} = reaction, t = now-start;
  if (type==='snack' || type==='duck') {
    professor.pose = 'prof_'+type; professor.action = type;
    if (t>2.4) resetActor();
    return;
  }
  const hint = type==='hint';
  const walk = hint?1.15:1.05, hold=hint?.64:.56;
  const amount = clamp(t<walk ? t/walk : t<=walk+hold ? 1 : 1-(t-walk-hold)/walk,0,1);
  const grip = pointOnLever();
  // The kicking boot ends 188 px from the sprite's left. The right elbow is at (145,148).
  const targetX = hint ? grip[0]-145 : meta.supports.slider_stand.left+10-188;
  const targetY = hint ? grip[1]-148 : home.y;
  professor = atHome();
  professor.x += (targetX-home.x)*amount;
  professor.stool = hint;
  const stepping = t<walk || t>walk+hold;
  professor.y += (targetY-home.y)*amount - (stepping?Math.abs(Math.sin(amount*Math.PI*(hint?5:7)))*5:0);
  professor.action = stepping ? (t<walk?'approach':'return') : (hint?'hint_touch':'kick');
  if (!stepping) {
    if (!reaction.sounded) {
      sound.play(hint?'lever':'grumble'); reaction.sounded = true;
      if (!hint) effects.kick = now;
    }
    if (hint) hintAngle = 35*Math.sin(Math.PI*clamp((t-walk)/hold,0,1));
    else professor.pose = 'prof_kick';
  } else hintAngle = 0;
  if (t>=walk*2+hold) {
    resetActor();
    if (demo && !hintDone) hintAt = now+3;
  }
}
function step() {
  if (mode==='exited') return;
  logger.tick(FIXED_DT);
  if (mode==='coop') {coop.step(FIXED_DT);return;}
  if (panelOpen) return;
  now += FIXED_DT;
  if (now>=autoAt-1e-9) {autoAt=Infinity; start(true);}
  else if (running) {
    elapsed = Math.min(active.duration,elapsed+FIXED_DT);
    while (eventIndex<active.events.length && active.events[eventIndex].t<=elapsed+1e-8) dispatch(active.events[eventIndex++]);
    if (branch && branch.t<=elapsed && branchAt===Infinity) branchAt=now;
    if (elapsed>=active.duration) finish();
  }
  actorStep();
}
function ballState() {
  const p = active ? sampleAt(active,elapsed) : {x:parts.capsule.x+22,y:parts.capsule.y+22,domino_a:0,domino_b:0};
  return {...p,angle:(p.x-192.468)*2.85,state:running?'running':active?'stopped':'ready'};
}
function visibleDivergence() {return branch && elapsed>=branch.t ? {...branch,age:now-branchAt} : null;}
function trace() {
  if (!active) return [];
  const pts = active.samples.filter(p=>p[0]<=elapsed+1e-8);
  if (elapsed>0 && pts.at(-1)?.[0]<elapsed-1e-7) {
    const {x,y}=ballState();pts.push([elapsed,x,y]);
  }
  return pts;
}
function render() {
  if (mode==='coop') {coop.render();return;}
  if (mode!=='solo') return;
  const ball = ballState();
  const ages = {};
  for (const k of ['bell','high_shelf','side_bin','slider_block','kick']) ages[k] = now-(effects[k]??-Infinity);
  ages.duck = reaction?.type==='duck' ? now-reaction.start : Infinity;
  const binEntered = active?.events.some(e=>e.type==='entry' && e.target==='side_bin' && e.t<=elapsed);
  drawScene(ctx,images,meta,{parts,ball,domino_a:ball.domino_a,domino_b:ball.domino_b,professor,
    hintAngle,hover,pipeOpen:prefs.pipe,effects:ages,scratches:bench.scratches,binEntered,
    jammed:bench.broken && active?.outcome==='jam' && elapsed>=active.duration,
    trail:{enabled:bench.trail,previous:previous?.samples||[],current:trace(),divergence:visibleDivergence()}});
  const lines = {kick:'이 받침, 또 이러네.',snack:'벨 소리가 유난이군.',duck:'선반까지 갈 일인가.'};
  const line = $('line'), words = prefs.speech && lines[professor.action];
  line.hidden = !words;
  if (words) {
    line.textContent = words; line.style.left = (professor.x+156)+'px';line.style.top = (professor.y+21)+'px';
  }
  if (panelOpen) sync();
}
window.render_game_to_text = () => JSON.stringify({
  mode,rampIdx:bench.r,sliderIdx:bench.s,ball:ballState(),lastResult:bench.lastResult,running,
  stats:bench.stats,combinations:bench.combinations,professor:{...professor,hintAngle},
  elapsed,events:active?.events.slice(0,eventIndex)||[],freeze30s:logger.frozen,
  trail:{enabled:bench.trail,previous:previous?.samples.length||0,current:trace().length,
    divergence:visibleDivergence(),scratches:bench.scratches},coop:coop.snapshot(),
  pipeOpen:prefs.pipe,muted:prefs.muted,speech:prefs.speech,
  coordinates:'1280×720 px, 좌상단 원점, 오른쪽 +x, 아래 +y'
});
function advance(ms) {
  accumulator += ms/1000;
  const ticks = Math.floor((accumulator+1e-10)/FIXED_DT);
  accumulator -= ticks*FIXED_DT;
  for (let i=0;i<ticks;i++) step();
}
window.advanceTime = ms => {
  if (!Number.isFinite(ms) || ms<0) throw new RangeError('경과 시간은 0 이상의 밀리초입니다.');
  manual = true; advance(ms); render();
};
let frameTime = performance.now();
function frame(t) {
  if (!manual) {advance(Math.min(100,Math.max(0,t-frameTime))); render();}
  frameTime=t; requestAnimationFrame(frame);
}
function resize() {
  displayScale = Math.min(innerWidth/1280,innerHeight/720);
  $('frame').style.setProperty('--scale',displayScale);
  refreshParts();
}
window.addEventListener('resize',resize);
resize(); showMode(); sync(); render(); requestAnimationFrame(frame);
