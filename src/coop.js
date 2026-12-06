import {getParts, sampleAt, simulate} from "./physics.js";
import {drawBinFront} from "./scene.js";

const SAMPLE_LOW = Object.freeze({rampIdx: 0, sliderIdx: 1, outcome: "side_bin"});
const SAMPLE_HIGH = Object.freeze({rampIdx: 1, sliderIdx: 1, outcome: "high_shelf"});
const EXIT_NAMES = {bell: "배달 벨", side_bin: "옆 수거함", high_shelf: "높은 선반"};
const LEVELS = ["낮게", "가운데", "높게"];
const ANGLES = [9, 24, 36];
const INLETS = [376, 320, 278];
const STORAGE_KEY = "taeyang.workshop.pair.slotB.v1";
const INLET_X = 716;
const LEFT = {x: -8, y: 178, scale: .49};
const RIGHT = {x: 574, y: 154, scale: .55};
const GRAVITY = 680;
const FORMAT = "taeyang-workshop-copy";
const BUILTIN_EXITS = [
  [null, "side_bin", null],
  [null, "high_shelf", "high_shelf"],
  ["bell", "bell", null]
];

function validateCopy(value, meta) {
  if (!value || typeof value !== "object") return null;
  const {rampIdx, sliderIdx, outcome} = value;
  if (![rampIdx, sliderIdx].every(n => Number.isInteger(n) && n >= 0 && n < 3)) return null;
  const row = meta?.trajectories?.[`r${rampIdx}s${sliderIdx}`];
  if (!Object.hasOwn(EXIT_NAMES, outcome) || outcome !== (row ? row.outcome : BUILTIN_EXITS[rampIdx][sliderIdx])) return null;
  return Object.freeze({rampIdx, sliderIdx, outcome});
}

function pack(copy) {
  return JSON.stringify({format: FORMAT, version: 1, ...copy});
}

function unpack(raw, meta) {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const data = JSON.parse(raw);
    return data?.format === FORMAT && data.version === 1 ? validateCopy(data, meta) : null;
  } catch { return null; }
}

function yOffset(copy) {
  return copy?.outcome === "high_shelf" ? -4 : copy?.outcome === "side_bin" ? 4 : 0;
}

function transform(frame, x, y) {
  return [frame.x + x * frame.scale, frame.y + y * frame.scale];
}

function copyPoint(model, t, frame) {
  const point = sampleAt(model.run,t);
  return transform(frame,point.x,point.y);
}

function joint(a, b, angleIdx, funnelIdx) {
  const radians = ANGLES[angleIdx] * Math.PI / 180;
  const tipY = 324 + yOffset(a.copy);
  const takeoff = a.hit + .12;
  const intake = copyPoint(a,takeoff,LEFT);
  const rear = [464 - 75*Math.cos(radians), tipY + 75*Math.sin(radians)];
  const feeder = [intake, [intake[0] + 18,intake[1] - 17], rear, [464,tipY]];
  const release = copyPoint(b,b.hit,RIGHT);
  const inletY = INLETS[funnelIdx];
  const outlet = [[INLET_X, inletY + 60], [INLET_X,444], [release[0] - 38,444], release];
  return {radians,tipY,takeoff,feeder,inletY,outlet};
}

function buildRun(a, b, angleIdx, funnelIdx) {
  const {radians,tipY,takeoff,feeder,inletY,outlet} = joint(a,b,angleIdx,funnelIdx);
  const vx = 490 * Math.cos(radians);
  const vy = -490 * Math.sin(radians);
  const airAt = t => [464 + vx * t, tipY + vy * t + 0.5 * GRAVITY * t * t];
  const descendTo = y => {
    const discriminant = vy * vy + 2 * GRAVITY * (y - tipY);
    return discriminant < 0 ? Infinity : (-vy + Math.sqrt(discriminant)) / GRAVITY;
  };
  const crossing = descendTo(inletY);
  // The 112 px funnel image has an 82 px opening. Leave space for the capsule radius.
  const connected = Number.isFinite(crossing) && Math.abs(airAt(crossing)[0] - INLET_X) <= 28;
  const airEnd = connected ? crossing : descendTo(473);
  const points = [{t: 0, p: copyPoint(a,0,LEFT)}];
  function add(t, p) { points.push({t, p}); }
  function flight(duration, sample) {
    const start = points.at(-1).t;
    const steps = Math.ceil(duration * 70);
    for (let i = 1; i <= steps; i++) {
      const t = duration * i / steps;
      add(start + t, sample(t));
    }
  }
  function through(p) {
    const last = points.at(-1);
    add(last.t + Math.hypot(p[0] - last.p[0], p[1] - last.p[1]) / 565, p);
  }
  flight(takeoff / 3,t => copyPoint(a,t*3,LEFT));
  feeder.slice(1).forEach(through);
  const flightStart = points.at(-1).t;
  flight(airEnd, airAt);
  const impact = points.at(-1).p;
  let receiverStart = Infinity, binEntryTime = Infinity;
  const effects = [];
  if (connected) {
    outlet.forEach(through);
    receiverStart = points.at(-1).t;
    flight((b.run.duration-b.hit)/1.8,t => copyPoint(b,b.hit+t*1.8,RIGHT));
    const binEntry = b.run.events.find(e => e.type === "entry" && e.target === "side_bin");
    if (binEntry) binEntryTime = receiverStart + (binEntry.t-b.hit)/1.8;
    for (const event of b.run.events.filter(e => e.t > b.hit && e.type === "impact")) {
      effects.push({t:receiverStart+(event.t-b.hit)/1.8, type:event.target});
    }
  }
  return {points, duration: points.at(-1).t, impact, impactTime: flightStart + airEnd, connected,
    destination: connected ? b.copy.outcome : "floor", receiverStart, binEntryTime, effects};
}

function atTime(path, time) {
  let i = 1;
  while (i < path.points.length && path.points[i].t < time) i++;
  const after = path.points[Math.min(i, path.points.length - 1)];
  const before = path.points[Math.max(0, Math.min(i - 1, path.points.length - 1))];
  const f = Math.min(1, Math.max(0, (time - before.t) / (after.t - before.t || 1)));
  return [0, 1].map(n => before.p[n] + (after.p[n] - before.p[n]) * f);
}

function partIcon(kind) {
  return `<span aria-hidden="true" class="pair-icon pair-icon-${kind}"></span>`;
}

function levelButtons(kind, title) {
  return `<fieldset class="pair-level"><legend>${partIcon(kind)}${title}</legend><div>${LEVELS.map((label,i) =>
    `<button type="button" id="coop-${kind}-${i}" data-level="${i}" data-control="${kind}" aria-label="${title} ${label}" aria-pressed="false">${label}</button>`
  ).join("")}</div></fieldset>`;
}

export function createCoop({root, images, audio, log, onReturn, getEligible, meta,
  isStoryMode = () => false, onConnected, onViewEnding}) {
  root.innerHTML = `
    <canvas class="pair-scene" width="1280" height="720" aria-label="왼쪽 출구에서 중앙 깔때기로 캡슐을 보내는 짝 작업대"></canvas>
    <header class="pair-head"><div><button id="coop-return" type="button">‹ &nbsp;개인 작업대</button><h2>짝 연결 작업대<span class="pair-prof" aria-hidden="true"></span></h2></div>
    <button id="coop-sources" type="button" aria-expanded="false">사본 보관함</button></header>
    <div id="coop-guide" hidden><strong class="act-chip">3 옆방 배달</strong><span id="coop-guide-text" role="status"></span><button type="button" id="coop-to-ending" hidden>엔딩 보기 →</button></div>
    <div class="pair-mark pair-left"><small>왼쪽 작업대 · 잠금</small><strong id="coop-a-name">내 사본</strong><button type="button" id="coop-export">내 기계 보내기</button></div>
    <div class="pair-mark pair-center"><small>함께 조절</small><strong>중앙 이음새</strong></div>
    <div class="pair-mark pair-right"><small>오른쪽 작업대 · 잠금</small><strong id="coop-b-name">친구 사본</strong><span id="coop-b-desc"></span></div>
    <button class="pair-art-control" id="coop-angle-handle" type="button" data-grip="angle" aria-label="출구 손잡이. 누르거나 위아래로 끌어 조절">${partIcon("angle")}</button>
    <button class="pair-art-control" id="coop-funnel-handle" type="button" data-grip="funnel" aria-label="깔때기 손잡이. 누르거나 위아래로 끌어 조절">${partIcon("funnel")}</button>
    <div class="pair-controls">
      <div class="pair-toolbar">${levelButtons("angle","출구 각도")}${levelButtons("funnel","깔때기 위치")}
      <div class="pair-action"><button type="button" id="coop-trail" aria-pressed="true">궤적</button><button type="button" id="coop-run"><img src="assets/ui/icon_play.png" alt=""><span>연결 굴리기</span></button></div></div>
      <p id="coop-status" role="status" aria-live="polite"></p>
    </div>
    <div class="pair-shade" hidden><section class="pair-drawer" role="dialog" aria-modal="true" aria-labelledby="pair-drawer-title">
      <header><h3 id="pair-drawer-title">사본 보관함</h3><button type="button" id="coop-close-sources">닫기</button></header>
      <fieldset><legend>친구 샘플 불러오기</legend><div><button type="button" id="coop-sample-low">낮은 출구</button><button type="button" id="coop-sample-high">높은 출구</button></div></fieldset>
      <fieldset><legend>이 기기의 B 슬롯</legend><div><button type="button" id="coop-save-b">내 사본을 B에 저장</button><button type="button" id="coop-load-b">저장한 B 불러오기</button></div></fieldset>
      <label for="coop-json">사본 JSON</label><textarea id="coop-json" maxlength="2048" spellcheck="false" placeholder="다른 작업대에서 복사한 사본 붙여 넣기"></textarea>
      <div class="pair-json-buttons"><button type="button" id="coop-copy">내 사본 JSON 복사</button><button type="button" id="coop-import">붙여 넣은 사본을 B에 저장</button></div>
      <p id="coop-source-status" role="status"></p>
    </section></div>`;
  const el = id => root.querySelector("#coop-" + id);
  const ctx = root.querySelector("canvas").getContext("2d");
  const shade = root.querySelector(".pair-shade");
  const models = new Map();
  function model(copy) {
    const key = copy.rampIdx * 3 + copy.sliderIdx;
    if (!models.has(key)) {
      const parts = getParts(meta,copy.rampIdx,copy.sliderIdx);
      const run = simulate(meta,copy.rampIdx,copy.sliderIdx);
      const hit = run.events.find(e => e.target === "slider_block").t;
      models.set(key,{copy,parts,run,hit});
    }
    return models.get(key);
  }
  let active = false, a = null, b = SAMPLE_LOW, bSource = "sample-low", slotB = null;
  let angleIdx = 1, funnelIdx = 1, trails = true, running = false;
  let path = null, last = null, previous = null, time = 0, touched = false;
  let split = null, popAge = 0;
  let grip = null, lastDragTarget = null;
  const eligible = () => validateCopy(getEligible(), meta);
  function readSlot() {
    try { slotB = unpack(localStorage.getItem(STORAGE_KEY), meta); } catch { slotB = null; }
  }
  function storeSlot(copy) {
    try { localStorage.setItem(STORAGE_KEY, pack(copy)); slotB = copy; return true; }
    catch { return false; }
  }
  function announce(msg) { el("status").textContent = msg; }
  function refresh() {
    const story = isStoryMode();
    const ended = !running && path && time >= path.duration;
    el("guide").hidden = !story;
    el("to-ending").hidden = !(story && ended && path.connected);
    if (story) {
      let hint = a
        ? "② 노란 [출구 각도] · [깔때기] 맞추고 ▶ 연결 굴리기"
        : "① 왼쪽 [내 기계 보내기] 누르기 (오른쪽은 조수 로봇 기계)";
      if (ended) hint = path.connected
        ? "연결 성공! 간식이 옆방까지 갔다."
        : "깔때기 옆으로 샜다. 출구 각도나 깔때기 한 칸만 바꾸고 ▶";
      el("guide-text").textContent = hint;
    }
    el("a-name").textContent = a ? "내 사본 · " + EXIT_NAMES[a.outcome] : "내 사본 자리";
    el("b-name").textContent = bSource === "sample-low" ? "조수 로봇 기계" : bSource === "sample-high" ? "친구 샘플" : "친구 사본";
    el("b-desc").textContent = bSource === "sample-low" ? "낮은 출구" : bSource === "sample-high" ? "높은 출구" : "B 슬롯 · " + EXIT_NAMES[b.outcome];
    el("export").disabled = running || !eligible();
    el("export").textContent = a ? "내 기계 다시 보내기" : "내 기계 보내기";
    el("run").disabled = !a;
    el("run").querySelector("span").textContent = running ? "멈춤" : "연결 굴리기";
    el("run").querySelector("img").src = running ? "assets/ui/icon_stop.png" : "assets/ui/icon_play.png";
    el("sources").disabled = running;
    el("copy").disabled = el("save-b").disabled = !a;
    el("load-b").disabled = !slotB;
    el("trail").setAttribute("aria-pressed", trails);
    for (const button of root.querySelectorAll("[data-control]")) {
      button.disabled = running;
      button.setAttribute("aria-pressed", Number(button.dataset.level) === (button.dataset.control === "angle" ? angleIdx : funnelIdx));
    }
    const angleHandle = el("angle-handle");
    const radians = ANGLES[angleIdx] * Math.PI / 180;
    const angleWidth = 75 * Math.cos(radians), angleHeight = 75 * Math.sin(radians);
    angleHandle.style.left = (464 - angleWidth - 16) + "px";
    angleHandle.style.top = (324 + yOffset(a || SAMPLE_LOW) - 16) + "px";
    angleHandle.style.width = (angleWidth + 32) + "px";
    angleHandle.style.height = (angleHeight + 32) + "px";
    const funnelHandle = el("funnel-handle");
    funnelHandle.style.left = (INLET_X - 56) + "px";
    funnelHandle.style.top = (INLETS[funnelIdx] - 22) + "px";
    angleHandle.disabled = funnelHandle.disabled = running;
  }
  function clearRuns() { running = false; path = last = previous = split = null; time = 0; }
  function adjust(kind, idx) {
    if (running || !Number.isInteger(idx) || idx < 0 || idx > 2) return;
    const old = kind === "angle" ? angleIdx : funnelIdx;
    if (old === idx) return;
    if (kind === "angle") angleIdx = idx; else funnelIdx = idx;
    path = split = null;
    audio(kind === "angle" ? "lever" : "knob");
    log("coop_edit", {control: kind, from: old, to: idx});
    announce((kind === "angle" ? "출구 각도" : "깔때기 위치") + " · " + LEVELS[idx]);
    refresh(); render();
  }
  function closeDrawer() {
    shade.hidden = true;
    el("sources").setAttribute("aria-expanded", "false");
    el("sources").focus();
  }
  function chooseB(copy, source) {
    b = Object.freeze({...copy}); bSource = source;
    clearRuns(); closeDrawer();
    audio("knob"); log("coop_import", {source, outcome:b.outcome});
    announce("오른쪽 사본 연결 · " + EXIT_NAMES[b.outcome]);
    refresh(); render();
  }
  function run() {
    if (running) {
      running = false; path = split = null; audio("roll_stop");
      log("coop_stop", {}); announce("멈춤 · 출구 각도나 깔때기 바꾸기");
    } else if (a) {
      path = buildRun(model(a),model(b),angleIdx,funnelIdx);
      split = last && path.points.find(({t,p}) => {
        const old = atTime(last,t);
        return Math.hypot(p[0]-old[0],p[1]-old[1]) >= 10;
      });
      popAge = 0;
      time = 0; running = true; touched = false;
      log("coop_run", {angleIdx, funnelIdx, bSource}); audio("roll");
      announce("간식 출발!");
    }
    refresh(); render();
  }
  let hoverPart = null, focusPart = null;
  const controlKind = target => {
    const button = target?.closest?.("button:enabled");
    return button?.dataset.control || button?.dataset.grip || null;
  };
  root.addEventListener("pointerover", e => { hoverPart = controlKind(e.target); render(); });
  root.addEventListener("pointerleave", () => { hoverPart = null; render(); });
  root.addEventListener("focusin", e => { focusPart = e.target.matches(":focus-visible") ? controlKind(e.target) : null; render(); });
  root.addEventListener("focusout", () => { focusPart = null; render(); });
  root.addEventListener("click", async e => {
    const button = e.target.closest("button");
    if (!button || button.disabled) return;
    const id = button.id.slice(5);
    if (button.dataset.control) return adjust(button.dataset.control, Number(button.dataset.level));
    if (button.dataset.grip) {
      if (lastDragTarget === button && e.detail !== 0) { lastDragTarget = null; return; }
      const kind = button.dataset.grip;
      return adjust(kind, ((kind === "angle" ? angleIdx : funnelIdx) + 1) % 3);
    }
    switch (id) {
      case "return": return onReturn();
      case "to-ending": return onViewEnding?.();
      case "run": return run();
      case "trail":
        trails = !trails; refresh(); render(); return;
      case "export": {
        const copy = eligible();
        if (!copy) return;
        a = copy; clearRuns(); audio("knob");
        log("coop_export", {rampIdx: a.rampIdx, sliderIdx: a.sliderIdx, outcome: a.outcome});
        announce("내 기계 도착 · 왼쪽 작업대"); refresh(); render(); return;
      }
      case "sources":
        readSlot(); refresh(); shade.hidden = false;
        el("source-status").textContent = "";
        el("sources").setAttribute("aria-expanded","true"); el("close-sources").focus(); return;
      case "close-sources": return closeDrawer();
      case "sample-low": return chooseB(SAMPLE_LOW, "sample-low");
      case "sample-high": return chooseB(SAMPLE_HIGH, "sample-high");
      case "load-b": if (slotB) chooseB(slotB, "slot-b"); return;
      case "save-b": case "import": {
        const copy = id === "save-b" ? a : unpack(el("json").value.trim(), meta);
        if (!copy) { el("source-status").textContent = "출구 도착 기록이 있는 사본 JSON 넣기"; return; }
        if (!storeSlot(copy)) { el("source-status").textContent = "B 슬롯 저장 실패 · 브라우저 저장 공간 확인"; return; }
        return chooseB(copy, "slot-b");
      }
      case "copy":
        if (!a) return;
        el("json").value = pack(a); el("json").focus(); el("json").select();
        try {
          await navigator.clipboard.writeText(el("json").value);
          el("source-status").textContent = "내 사본 JSON 복사 완료";
        } catch { el("source-status").textContent = "선택된 JSON 복사하기"; }
        return;
    }
  });
  root.addEventListener("keydown", e => {
    if (shade.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDrawer(); }
    if (e.key === "Tab") {
      const items = [...shade.querySelectorAll("button:not(:disabled), textarea")];
      if (e.shiftKey && document.activeElement === items[0]) { e.preventDefault(); items.at(-1).focus(); }
      if (!e.shiftKey && document.activeElement === items.at(-1)) { e.preventDefault(); items[0].focus(); }
    }
  });
  for (const button of root.querySelectorAll("[data-grip]")) {
    button.addEventListener("pointerdown", e => {
      if (running || e.button !== 0 || grip) return;
      lastDragTarget = null;
      const kind = button.dataset.grip;
      grip = {id:e.pointerId, kind, startY:e.clientY, idx:kind === "angle" ? angleIdx : funnelIdx, moved:false};
      button.setPointerCapture(e.pointerId);
    });
    button.addEventListener("pointermove", e => {
      if (!grip || grip.id !== e.pointerId) return;
      const dy = (grip.startY - e.clientY) * 720 / root.getBoundingClientRect().height;
      if (Math.abs(dy) > 9) grip.moved = true;
      if (grip.moved) adjust(grip.kind, Math.min(2, Math.max(0, grip.idx + Math.round(dy / 42))));
    });
    const release = e => {
      if (!grip || grip.id !== e.pointerId) return;
      if (grip.moved) lastDragTarget = button;
      grip = null;
    };
    button.addEventListener("pointerup",release); button.addEventListener("pointercancel",release);
  }
  function step(dt) {
    if (!active || !Number.isFinite(dt) || dt <= 0) return;
    if (split && time >= split.t) popAge += dt;
    if (!running) { reactionAge += dt; return; }
    const from = time;
    time = Math.min(path.duration, time + dt);
    if (!touched && time >= path.impactTime) { touched = true; audio("bounce"); }
    path.effects.filter(e => e.t > from && e.t <= time).forEach(e => audio(e.type));
    if (time >= path.duration) {
      running = false; reactionAge = 0; previous = last; last = path; audio("roll_stop");
      const end = path.points.at(-1).p.map(Math.round);
      log("coop_result", {angleIdx, funnelIdx, connected:path.connected, destination:path.destination, x:end[0], y:end[1]});
      if (path.connected) {
        announce("깔때기 통과 → " + EXIT_NAMES[path.destination] + " 도착");
        onConnected?.(path.destination);
      } else announce("깔때기 옆 → 바닥 착지");
      refresh();
    }
  }
  function sprite(key, x, y, w, h, rotate = 0, cx = 0, cy = 0) {
    const img = images[key];
    if (!img || ("complete" in img && (!img.complete || !img.naturalWidth))) return;
    ctx.save(); ctx.translate(x + cx, y + cy); ctx.rotate(rotate); ctx.drawImage(img, -cx, -cy, w, h); ctx.restore();
  }
  function strokeLine(points, color, width, dash = []) {
    ctx.save(); ctx.lineWidth = width; ctx.strokeStyle = color; ctx.setLineDash(dash);
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.beginPath();
    points.forEach(([x,y], i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.stroke(); ctx.restore();
  }
  function pipe(points, width = 20) {
    strokeLine(points, "#39312a", width + 5);
    strokeLine(points, "#938575", width); strokeLine(points.map(([x,y]) => [x,y-3]), "#c9baa4", 3);
  }
  function trace(run, t, old) {
    if (!trails || !run || t <= 0) return;
    const points = run.points.filter(k => k.t <= t).map(k => k.p);
    points.push(atTime(run,t));
    strokeLine(points,old ? "rgba(36,30,26,.48)" : "#E63946",old ? 3 : 3.5,old ? [2,9] : []);
    if (!old) {
      ctx.fillStyle = "#E63946";
      for (let i=.16;i<t;i+=.16) {
        const [x,y] = atTime(run,i);
        ctx.beginPath();ctx.arc(x,y,3,0,Math.PI*2);ctx.fill();
      }
    }
  }
  function poseAt(run, receive) {
    const pose = {domino_a:0,domino_b:0,bell:0,side_bin:0,high_shelf:0};
    if (!run?.connected || time < run.receiverStart) return pose;
    const elapsed = time - run.receiverStart;
    Object.assign(pose,sampleAt(receive.run,receive.hit + elapsed*1.8));
    const hit = run.effects.find(e => e.type === run.destination);
    if (hit && time >= hit.t) {
      const age = time - hit.t + (running ? 0 : reactionAge);
      pose[hit.type] = Math.exp(-7*age)*Math.sin(age*42+.45);
    }
    return pose;
  }
  function scaledPart(name, model, frame, extraAngle = 0, dx = 0, dy = 0) {
    const p = model.parts[name];
    const [x,y] = transform(frame,p.x,p.y);
    sprite(name,x+dx,y+dy,p.width*frame.scale,p.height*frame.scale,(p.angle+extraAngle)*Math.PI/180,p.pivot[0]*frame.scale,p.pivot[1]*frame.scale);
  }
  let reactionAge = 0;
  function render() {
    if (!active) return;
    ctx.clearRect(0,0,1280,720);
    for (const x of [302, 962]) strokeLine([[x,131],[x,218]], "#aa9e8d",1,[2,9]);
    strokeLine([[28,488],[1252,488]], "#aa9a84",3);
    for (let x = 42; x <= 1240; x += 18) strokeLine([[x,488],[x-6,494]],"#c2b4a1",1.5);
    const send = model(a || SAMPLE_LOW), receive = model(b);
    const {feeder,inletY,outlet} = joint(send,receive,angleIdx,funnelIdx);
    const old = running ? last : (path ? previous : last);
    trace(old,old?.duration,true); trace(path,running ? time : path?.duration,false);
    ctx.save(); ctx.globalAlpha = a ? 0.86 : 0.32;
    for (const name of ["chute","ramp_ratchet_plate","ramp","ramp_hinge_lever","slider_rail","slider_block","slider_knob"]) scaledPart(name,send,LEFT);
    pipe(feeder.slice(0,-1),16);
    ctx.restore();
    const highlight = !running && shade.hidden && (hoverPart || focusPart);
    const rear = feeder.at(-2);
    if (highlight === "angle") strokeLine(feeder.slice(-2),"rgba(36,30,26,.52)",34);
    pipe(feeder.slice(-2),22);
    ctx.fillStyle="#ffd166"; ctx.strokeStyle="#352b24"; ctx.lineWidth=3;
    ctx.beginPath(); ctx.arc(rear[0],rear[1],10,0,2*Math.PI); ctx.fill(); ctx.stroke();
    pipe(outlet,17);
    if (highlight === "funnel") {
      ctx.save();
      ctx.filter = "drop-shadow(2px 0 0 rgba(36,30,26,.48)) drop-shadow(-2px 0 0 rgba(36,30,26,.48)) drop-shadow(0 2px 0 rgba(36,30,26,.48)) drop-shadow(0 -2px 0 rgba(36,30,26,.48))";
    }
    sprite("pair_funnel",INLET_X-55,inletY-21,112,100);
    if (highlight === "funnel") ctx.restore();
    const pose = poseAt(path,receive);
    const stand = meta.supports.domino_stand;
    const deck = transform(RIGHT,stand.left,stand.top);
    const edge = transform(RIGHT,stand.right,stand.top);
    strokeLine([[deck[0]+5,487],[deck[0]+5,deck[1]], [edge[0]-5,edge[1]],[edge[0]-5,487]],"#b3a18a",5);
    strokeLine([deck,edge],"#68584a",5);
    for (const name of ["slider_rail","slider_block","slider_knob","high_shelf","side_bin","domino_a","domino_b","bell"]) {
      const angle = name.startsWith("domino_") ? pose[name] : name === "bell" ? pose.bell*5 : 0;
      scaledPart(name,receive,RIGHT,angle,name === "side_bin" ? pose.side_bin*3 : 0,name === "high_shelf" ? pose.high_shelf*3 : 0);
    }
    if (trails && split && time >= split.t) {
      const [x,y] = split.p;
      const bump = popAge < .6 ? 1 + .28*Math.sin(Math.PI*popAge/.6) : 1;
      strokeLine([[x-7*bump,y+8.5*bump],[x+7*bump,y-8.5*bump]],"#241E1A",3.5);
      ctx.fillStyle = "#241E1A";
      ctx.beginPath(); ctx.arc(x,y,3.5,0,Math.PI*2); ctx.fill();
    }
    if (a) {
      const p = path ? atTime(path,time) : copyPoint(send,0,LEFT);
      const r = path && time >= path.receiverStart ? 11 : 10;
      sprite("capsule",p[0]-r,p[1]-r,r*2,r*2,path ? time*6 : 0,r,r);
      if (path && time >= path.binEntryTime) {
        const bin = receive.parts.side_bin;
        const [x,y] = transform(RIGHT,bin.x,bin.y);
        drawBinFront(ctx,images.side_bin,x+pose.side_bin*3,y,bin.width*RIGHT.scale,bin.height*RIGHT.scale);
      }
    }
  }
  function snapshot() {
    const ended = !running && path && time >= path.duration;
    const earlier = running || !path ? last : previous;
    const result = run => run ? (run.connected ? "connected" : "missed") : null;
    return {active, a:a && {...a}, b:{...b}, bSource, angleIdx, funnelIdx, running, trails,
      outcome:ended ? result(path) : null, previousOutcome:result(earlier),
      ball:a ? path ? atTime(path,time).map(Math.round) : copyPoint(model(a),0,LEFT).map(Math.round) : null,
      landing:ended ? path.points.at(-1).p.map(Math.round) : null,
      previousLanding:earlier ? earlier.points.at(-1).p.map(Math.round) : null,
      destination:ended ? path.destination : null, slotB:slotB && {...slotB},
      receiverPose:poseAt(path,model(b)), impacts:path ? path.effects.filter(e=>time >= e.t).map(e=>e.type) : [],
      divergence:split && time >= split.t ? split.p.map(Math.round) : null};
  }
  function enter() {
    active = true; root.hidden = false; readSlot(); refresh();
    announce(a ? "양쪽 작업대 준비 완료" : eligible() ? "왼쪽 작업대에 내 기계 보내기" : "개인 작업대에서 출구에 간식 보내기");
    render(); el("return").focus();
  }
  function leave() {
    if (running) { running = false; path = null; audio("roll_stop"); }
    active = false; root.hidden = true; shade.hidden = true; grip = hoverPart = focusPart = null;
    el("sources").setAttribute("aria-expanded","false");
  }
  function reset() {
    if (running) audio("roll_stop");
    clearRuns();
    a = null; b = SAMPLE_LOW; bSource = "sample-low";
    angleIdx = funnelIdx = 1; trails = true;
    reactionAge = popAge = 0; touched = false;
    grip = lastDragTarget = hoverPart = focusPart = null;
    shade.hidden = true; el("sources").setAttribute("aria-expanded","false");
    el("json").value = el("source-status").textContent = "";
    announce(""); refresh(); render();
  }
  return {enter, leave, step, render, snapshot, reset, refresh};
}
