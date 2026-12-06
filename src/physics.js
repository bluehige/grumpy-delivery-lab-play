// 화면 좌표계는 오른쪽·아래가 양수다. 시간 단위는 초, 길이 단위는 원본 화면 픽셀이다.
export const FIXED_DT = 1 / 60;
const RAD = Math.PI / 180;
const FOLDED_ANGLE = -56;
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (v, s) => [v[0] * s, v[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const norm = v => Math.hypot(...v);
const unit = v => mul(v, 1 / norm(v));
const upNormal = v => [v[1], -v[0]];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rotate = (v, a) => [Math.cos(a)*v[0] - Math.sin(a)*v[1], Math.sin(a)*v[0] + Math.cos(a)*v[1]];
const world = (p, xy) => add(add([p.x, p.y], p.pivot), rotate(sub(xy, p.pivot), p.angle * RAD));

// physics_layout.outline()에서 PNG 불투명 경계를 0.8px 허용오차로 단순화한 결과.
// parts_meta의 시각 외곽선(0.65px)은 벨의 좁은 틈과 도미노 모서리에서 미세하게 다르다.
const dominoOutline = [[6,2],[3,5],[3,59],[2,60],[2,70],[6,75],[28,75],[29,74],[28,7],[22,2]];
const bellOutline = [[37,4],[36,6],[37,10],[40,11],[41,13],[30,17],[27,21],[25,35],[22,45],[17,54],[8,58],[9,62],[7,64],[7,71],[12,75],[79,75],[85,72],[85,64],[81,61],[83,58],[74,54],[68,47],[65,39],[62,22],[59,18],[56,16],[51,15],[48,12],[53,10],[54,5],[50,3]];
const outlines = {domino_a: dominoOutline, domino_b: dominoOutline, bell: bellOutline};

export function getParts(meta, rampIndex, sliderIndex, {broken = false} = {}) {
  if (![rampIndex, sliderIndex].every(n => Number.isInteger(n) && n >= 0 && n < 3)) {
    throw new RangeError('경사판과 받침 위치는 0부터 2까지의 정수입니다.');
  }
  const parts = Object.fromEntries(Object.entries(meta.parts).map(([k, v]) => [k, {...v}]));
  const x = meta.snaps.rail_grooves[sliderIndex][0];
  const dx = x - (parts.slider_block.x + parts.slider_block.art_geometry.rail_anchor[0]);
  parts.slider_block.x += dx;
  parts.slider_knob.x += dx;
  parts.ramp.angle = broken ? FOLDED_ANGLE : meta.snaps.ramp_angles[rampIndex];
  parts.ramp_hinge_lever.angle = meta.snaps.lever_angles[rampIndex];
  for (const p of [parts.slider_knob, parts.ramp_hinge_lever]) {
    const [a,b] = p.art_geometry.hitbox;
    const [cx,cy] = world(p, mul(add(a,b), 0.5));
    const width = Math.max(48, b[0]-a[0]), height = Math.max(48, b[1]-a[1]);
    p.input_rect = {x:cx-width/2, y:cy-height/2, width, height};
  }
  return parts;
}

function edge(a, b, target, feature) {
  const d = sub(b, a);
  return {a, b, d, len2: Math.max(dot(d,d), 1e-8), target, feature};
}

function polygonEdges(points, target, feature) {
  return points.map((a,i) => edge(a, points[(i+1) % points.length], target, feature));
}

function fixtures(meta, parts) {
  const rows = [];
  function surface(name, feature, ends) {
    rows.push(edge(world(parts[name], ends[0]), world(parts[name], ends[1]), name, feature));
  }
  const block = parts.slider_block.art_geometry;
  surface('slider_block','spring',block.surface);
  surface('slider_block','left',[block.surface[0],[5,80]]);
  surface('slider_block','right',[block.surface[1],[125,80]]);
  surface('high_shelf','top',parts.high_shelf.art_geometry.surface);
  surface('high_shelf','edge',[[5,51],[5,63]]);
  surface('high_shelf','bottom',[[5,63],[165,63]]);
  surface('high_shelf','bracket',[[26,63],[26,93]]);
  surface('high_shelf','bracket',[[26,93],[60,63]]);
  const bin = parts.side_bin.art_geometry;
  surface('side_bin','left_inner',[bin.opening[0],bin.inside_floor[0]]);
  surface('side_bin','right_inner',[bin.opening[1],bin.inside_floor[1]]);
  surface('side_bin','bottom',bin.inside_floor);
  for (const name of ['slider_rail','domino_a','domino_b','bell']) {
    const points = (outlines[name] || parts[name].polygon).map(pt => world(parts[name], pt));
    rows.push(...polygonEdges(points, name, name === 'slider_rail' ? 'track' : 'body'));
  }
  const stand = meta.supports.domino_stand;
  rows.push(edge([0,stand.bottom],[meta.canvas[0],stand.bottom],'bench','top'));
  rows.push(edge([stand.left,stand.top],[stand.right,stand.top],'domino_stand','top'));
  return rows;
}

function closest(p, e) {
  return add(e.a, mul(e.d, clamp(dot(sub(p, e.a),e.d) / e.len2, 0, 1)));
}

function position(start, velocity, accel, dt) {
  return add(start, mul(add(velocity, mul(accel, dt / 2)), dt));
}

function firstContact(start, velocity, rows, params) {
  const {gravity, radius, max_collision_step: step} = params;
  const accel = [0,gravity], radius2 = radius * radius;
  for (let i = 1; i * step <= 3.5; i++) {
    const t = i * step, p = position(start, velocity, accel, t), speed = add(velocity,mul(accel,t));
    let best = null;
    for (const e of rows) {
      if (p[0] < Math.min(e.a[0],e.b[0])-radius || p[0] > Math.max(e.a[0],e.b[0])+radius ||
          p[1] < Math.min(e.a[1],e.b[1])-radius || p[1] > Math.max(e.a[1],e.b[1])+radius) continue;
      const delta = sub(p, closest(p,e));
      if (dot(delta,delta) > radius2 || dot(delta,speed) >= -0.00001) continue;
      let lo = t-step, hi = t;
      for (let j=0; j<24; j++) {
        const mid = (hi+lo)/2, sample = position(start,velocity,accel,mid);
        const distance = sub(sample,closest(sample,e));
        if (dot(distance,distance) <= radius2) hi = mid;
        else lo = mid;
      }
      if (!best || hi < best.dt) {
        const center = position(start,velocity,accel,hi);
        best = {dt:hi, center, point:closest(center,e), velocity:add(velocity,mul(accel,hi)), edge:e};
      }
    }
    if (best) return best;
  }
  throw new Error('캡슐 비행 중 장치나 작업대와의 접촉을 찾을 수 없습니다.');
}

function centroid(points) {
  let sum = [0,0], area2 = 0;
  for (const e of polygonEdges(points)) {
    const weight = cross(e.a,e.b);
    sum = add(sum,mul(add(e.a,e.b),weight));
    area2 += weight;
  }
  return mul(sum,1/(3*area2));
}

// 회전 도미노의 변과 다음 물체의 변 사이에 실제 교점이 생기는지 검사한다.
function touchPoint(rotating, fixed) {
  for (const a of polygonEdges(rotating)) {
    for (const b of fixed) {
      const det = cross(a.d,b.d);
      if (Math.abs(det) < 1e-10) continue;
      const gap = sub(b.a,a.a);
      const t = cross(gap,b.d) / det, u = cross(gap,a.d) / det;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return add(a.a,mul(a.d,t));
    }
  }
  return null;
}

function fallChain(run, parts, hit, params, startTime) {
  const inertia = (32**2 + 78**2) / 3;
  const firstPivot = world(parts.domino_a, parts.domino_a.pivot);
  const arm = firstPivot[1] - hit.point[1];
  let omega = .7 * 1.2 * Math.max(0, hit.velocity[0]) * arm / (inertia + .7 * arm**2);
  let time = startTime;
  const dt = params.max_collision_step;
  for (const [name, next] of [['domino_a','domino_b'],['domino_b','bell']]) {
    const part = parts[name], pivot = world(part,part.pivot);
    const local = outlines[name].map(p => sub(world(part,p),pivot));
    const obstacle = polygonEdges(outlines[next].map(p => world(parts[next],p)));
    const center = centroid(local);
    const touch = angle => touchPoint(local.map(p => add(pivot,rotate(p,angle))),obstacle);
    let angle = 0, point = null;
    const motion = run.rotations[name];
    motion.push([time,0]);
    for (let i=0; i<500; i++) {
      omega += params.gravity * rotate(center,angle)[0] / inertia * dt;
      if (omega <= 0 || angle >= Math.PI/2) return 'domino_stop';
      const end = angle + omega*dt;
      point = touch(end);
      if (point) {
        let lo=angle, hi=end;
        for (let j=0; j<22; j++) {
          const mid=(lo+hi)/2, trial=touch(mid);
          if (trial) { hi=mid; point=trial; } else lo=mid;
        }
        time += (hi-angle)/omega;
        motion.push([time,hi/RAD]);
        run.events.push({t:time,type:'impact',source:name,target:next,point,center:hit.center,
                         angle_deg:hi/RAD,angular_speed:omega});
        if (next === 'bell') return 'bell';
        const leverage = world(parts[next],parts[next].pivot)[1] - point[1];
        const incomingArm = pivot[1]-point[1];
        omega = 1.15 * omega * incomingArm * leverage / (leverage**2 + incomingArm**2);
        break;
      }
      time += dt;
      angle = end;
      motion.push([time,angle/RAD]);
    }
    if (!point) return 'domino_stop';
  }
  return 'domino_stop';
}

// 위치는 운동 구간의 해로 계산해 충돌 순간과 60Hz 사이를 정확히 표시한다.
function ballAt(run,time) {
  const segments = run.motion;
  const seg = segments.find(s => time <= s.end) || segments[segments.length-1];
  return position(seg.start, seg.velocity, seg.accel, clamp(time,seg.t,seg.end)-seg.t);
}

function angleAt(frames,time) {
  if (!frames.length || time < frames[0][0]) return 0;
  let lo=0, hi=frames.length-1;
  if (time >= frames[hi][0]) return frames[hi][1];
  while (hi-lo > 1) {
    const mid=(hi+lo) >> 1;
    if (time < frames[mid][0]) hi=mid;
    else lo=mid;
  }
  const [t,a]=frames[lo], [end,b]=frames[hi];
  return a+(b-a)*(time-t)/(end-t);
}

export function sampleAt(run,time) {
  const [x,y] = ballAt(run,time);
  return {x,y,domino_a:angleAt(run.rotations.domino_a,time),domino_b:angleAt(run.rotations.domino_b,time)};
}

export function simulate(meta, rampIndex, sliderIndex, options = {}) {
  const parts = getParts(meta,rampIndex,sliderIndex,options), params=meta.physical_parameters;
  const {gravity, radius, spring_speed, restitution, rolling_acceleration_factor} = params;
  const accel=[0,gravity], still=[0,0];
  const run={ramp_index:rampIndex,slider_index:sliderIndex,motion:[],rotations:{domino_a:[],domino_b:[]},events:[],samples:[]};
  let time=0;
  function advance(start,velocity,acceleration,dt) {
    run.motion.push({t:time,end:time+dt,start,velocity,accel:acceleration});
    time += dt;
  }
  function event(type,source,target,point,center,extra={}) {
    run.events.push({t:time,type,source,target,point,center,...extra});
  }
  function finish(outcome) {
    run.outcome=outcome;
    run.last_event_time=run.events[run.events.length-1].t;
    run.duration=Math.max(time,run.last_event_time);
    for (let tick=0; tick*FIXED_DT<run.duration; tick++) {
      const t=tick*FIXED_DT;
      run.samples.push([t,...ballAt(run,t)]);
    }
    run.samples.push([run.duration,...ballAt(run,run.duration)]);
    return run;
  }
  const [chuteA,chuteB]=parts.chute.art_geometry.surface.map(p=>world(parts.chute,p));
  const chuteU=unit(sub(chuteB,chuteA)), chuteN=upNormal(chuteU);
  const launch=mul(chuteU,279), outlet=add(chuteB,mul(chuteN,radius));
  advance(add(chuteA,mul(chuteN,radius)), launch, still, norm(sub(chuteB,chuteA))/279);
  event('release','chute','air',chuteB,outlet);
  const [a,b]=parts.ramp.art_geometry.surface.map(p=>world(parts.ramp,p));
  const rampHit=firstContact(outlet,launch,[edge(a,b,'ramp','rolling_face')],params);
  advance(outlet,launch,accel,rampHit.dt);
  event('contact','capsule','ramp',rampHit.point,rampHit.center);
  if (options.broken) return finish('jam');
  const u=unit(sub(b,a)), n=upNormal(u), speed=dot(rampHit.velocity,u);
  const distance=dot(sub(b,rampHit.point),u), rollAccel=rolling_acceleration_factor*gravity*u[1];
  const exitSpeed=Math.sqrt(speed**2+2*rollAccel*distance);
  advance(rampHit.center,mul(u,speed),mul(u,rollAccel),2*distance/(speed+exitSpeed));
  let p=add(b,mul(n,radius)), v=mul(u,exitSpeed);
  event('release','ramp','air',b,p);
  const rows=fixtures(meta,parts);
  const [left,right]=parts.side_bin.art_geometry.opening.map(pt=>world(parts.side_bin,pt));
  let entered=false;
  for (let count=0; count<8; count++) {
    const hit=firstContact(p,v,rows,params);
    const disc=v[1]**2 + 2*gravity*(left[1]-p[1]);
    if (disc >= 0) {
      const crossing=(-v[1]+Math.sqrt(disc))/gravity, x=p[0]+v[0]*crossing;
      if (crossing>0 && crossing<hit.dt && x>=left[0]+radius && x<=right[0]-radius) {
        const mouth=[x,left[1]];
        event('entry','capsule','side_bin',mouth,mouth,{t:time+crossing});
        entered=true;
      }
    }
    advance(p,v,accel,hit.dt);
    const {target,feature}=hit.edge;
    event('impact','capsule',target,hit.point,hit.center,{feature});
    const normal=unit(sub(hit.center,hit.point));
    if (target==='slider_block' && feature==='spring' && normal[1]<-.75) {
      const along=unit(hit.edge.d), out=upNormal(along);
      const rebound=Math.hypot(spring_speed,restitution*dot(hit.velocity,out));
      p=add(hit.center,mul(out,.001));
      v=add(mul(along,dot(hit.velocity,along)),mul(out,rebound));
      continue;
    }
    if (target==='domino_a') return finish(fallChain(run,parts,hit,params,time));
    if (target==='side_bin') return finish(entered?'side_bin':'bin_edge');
    if (target==='high_shelf') return finish(feature==='top' && normal[1]<-.9?'high_shelf':'shelf_edge');
    return finish(target);
  }
  throw new Error('받침 반발 횟수가 모델 범위를 벗어났습니다.');
}
