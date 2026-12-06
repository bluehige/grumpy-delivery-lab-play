// 모든 부품·접촉점·손잡이가 물리 엔진과 같은 1280×720 좌표를 사용한다.
const INK = '#241E1A';
const RED = '#E63946';
const WOOD = '#B7A68E';
const IRON = '#8C8275';
const PENCIL = '#5C4D42';
const RAD = Math.PI / 180;
// 원화의 앞 테두리 위쪽 곡선과 철판을 포함한다. 입구 뒤의 옛 캡슐은 제외한다.
const BIN_FRONT = new Path2D('M5.7 36.4Q58.5 43.2 128.8 35.6L130 45.8L122 60L119 64L121 70L115.5 100Q63 107 22 100L16 70L18.4 64L14 60L6.5 47Z');

function paint(ctx, path, fill, stroke = PENCIL, width = 2.4) {
  const shape = new Path2D(path);
  if (fill) { ctx.fillStyle = fill; ctx.fill(shape); }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke(shape);
}

function platform(ctx, stand, hit) {
  const {left:x, top:y, right:end, bottom:floor} = stand;
  const width = end-x, depth = floor-y-7;
  ctx.save();
  ctx.translate(hit,0);
  for (const lx of [x+10,end-27]) {
    paint(ctx, `M${lx} ${y+7}v${depth}h9l2 -${depth}z`,WOOD);
    paint(ctx, `M${lx+8} ${y+25}l13 -18h9l-21 29z`,IRON);
  }
  paint(ctx,`M${x} ${y}q${width/2} -1 ${width} 0l-1 8q-${width/2} 1 -${width-1} 0z`,WOOD);
  paint(ctx,`M${x+7} ${y+4}h21m6 0h4`,null,PENCIL,1.4);
  ctx.restore();
}

function steps(ctx) {
  // 다섯 발판의 윗면이 32px씩 올라간다. 도착 발판은 레버 바로 아래다.
  paint(ctx,'M160 610v-32h33v-32h33v-32h33v-32h33v-32h33v160Z',WOOD);
  for (let i=0; i<5; i++) {
    const x=160+i*33, y=578-i*32;
    paint(ctx,`M${x-2} ${y}h36v5h-36z`, '#D8CEBC',PENCIL,1.8);
    paint(ctx,`M${x+6} ${y+15}l11 -.7m3 0h4`,null,IRON,1.3);
  }
}

function trace(ctx, samples) {
  ctx.beginPath();
  for (let i=0; i<samples.length; i++) {
    const [,x,y]=samples[i];
    if (i===0) ctx.moveTo(x,y);
    else ctx.lineTo(x,y);
  }
  ctx.stroke();
}

function trails(ctx, trail) {
  if (!trail?.enabled) return;
  ctx.save();
  const previous=trail.previous || [], current=trail.current || [];
  ctx.strokeStyle=INK;
  ctx.globalAlpha=.48;
  ctx.lineWidth=4;
  ctx.setLineDash([1,10]);
  trace(ctx,previous);
  ctx.setLineDash([]);
  ctx.globalAlpha=1;
  ctx.strokeStyle=RED;
  ctx.fillStyle=RED;
  ctx.lineWidth=3;
  trace(ctx,current);
  let nextDot=(current[0]?.[0] || 0)+.15;
  for (const [t,x,y] of current) {
    if (t<nextDot) continue;
    ctx.beginPath(); ctx.arc(x,y,3.5,0,Math.PI*2); ctx.fill();
    nextDot+=.15;
  }
  if (trail.divergence) {
    const {point:[x,y],age}=trail.divergence;
    const pop=age>=0 && age<.6 ? Math.sin(Math.PI*age/.6) : 0;
    const length=22+2*pop;
    ctx.strokeStyle=INK;
    ctx.lineWidth=3.5;
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+length*.6,y-length*.8); ctx.stroke();
    ctx.fillStyle=INK;
    ctx.beginPath(); ctx.arc(x,y,3.5,0,Math.PI*2); ctx.fill();
  }
  ctx.restore();
}

function scratch(ctx, image, snaps, family, index) {
  if (!Number.isInteger(index) || index<0 || index>2) return;
  let [x,y] = (family==='ramp' ? snaps.ramp_grooves : snaps.rail_grooves)[index];
  if (family==='ramp') {
    const [hx,hy]=snaps.ramp_hinge;
    const distance=Math.hypot(hx-x,hy-y);
    x+=(hx-x)*15/distance; y+=(hy-y)*15/distance;
  } else {
    x+=index===2 ? -23 : 23;
    y+=2;
  }
  ctx.save();
  ctx.globalAlpha=.88;
  // 원화의 밝은 긁힘을 살려 갈색 톱니판과 회색 레일 양쪽에서 읽히게 한다.
  ctx.filter='brightness(1.35)';
  ctx.drawImage(image,x-12,y-6,24,12);
  ctx.restore();
}

function ring(age, amplitude, frequency, duration) {
  if (!(age>=0 && age<duration)) return 0;
  return amplitude*Math.sin(age*frequency)*(1-age/duration)**2;
}

function sprite(ctx, image, part, angle=part.angle, dx=0, dy=0) {
  const [px,py]=part.pivot;
  ctx.save();
  ctx.translate(part.x+px+dx,part.y+py+dy);
  ctx.rotate(angle*RAD);
  ctx.drawImage(image,-px,-py,part.width,part.height);
  ctx.restore();
}

function shelf(ctx, image, part, age) {
  if (!(age>=0 && age<.65)) { sprite(ctx,image,part); return; }
  // 저장 단지와 옛 캡슐이 놓인 윗부분만 움직인다. 선반과 벽의 흠집은 제자리다.
  const cut=51, {x,y,width,height}=part;
  const sx=image.width/width, sy=image.height/height;
  ctx.drawImage(image,0,cut*sy,image.width,(height-cut)*sy,x,y+cut,width,height-cut);
  const shift=ring(age,4,43,.65);
  ctx.drawImage(image,0,0,image.width,cut*sy,x+shift,y-Math.abs(shift)*.55,width,cut);
}

function openCover(ctx, image, part) {
  // 닫힌 그림의 흐린 철색 테두리를 같은 중심선에 진한 4px 잉크로 다시 긋는다.
  const [px,py]=part.pivot;
  ctx.save();
  ctx.translate(part.x+px,part.y+py);
  ctx.rotate(-107*RAD);
  ctx.translate(-px,-py);
  ctx.drawImage(image,0,0,part.width,part.height);
  paint(ctx,'M6 23L19 10Q33 4 46.4 10.6l14 12.5 2 23.8-12.9 15.5q-15.4 6.1-30.5.1L5.8 47.7Z',null,INK,4);
  ctx.strokeStyle=INK;
  ctx.lineWidth=2;
  for (const [x,y,r] of [[34.4,36.8,21.5],[34.4,36.8,16.8],[16.8,19.2,2.3],[51.8,54,2.3]]) {
    ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.stroke();
  }
  paint(ctx,'M5.4 24.1l9.4-.4.3 11.1-9.7.9Zm.1 14.5 9.5-.5-.1 11-9 .8Z',WOOD,INK,2);
  ctx.restore();
}

function capsule(ctx, image, part, ball) {
  if (!ball) return;
  const [cx,cy]=part.art_geometry.center;
  ctx.save();
  ctx.translate(ball.x,ball.y);
  ctx.rotate((ball.angle || 0)*RAD);
  ctx.drawImage(image,-cx,-cy,part.width,part.height);
  ctx.restore();
}

export function drawBinFront(ctx,image,x,y,width,height) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(width/136,height/110);
  ctx.clip(BIN_FRONT);
  ctx.drawImage(image,0,0,136,110);
  ctx.restore();
}

function bellLines(ctx,bell,age) {
  if (!(age>=0 && age<.85)) return;
  ctx.save();
  ctx.translate(bell.x,bell.y);
  ctx.globalAlpha=Math.min(1,(.85-age)/.2);
  const spread=ring(age,2,42,.85);
  ctx.translate(46,0);
  paint(ctx,`M${-27-spread} -1q-4.6 3.6 -5.6 10 M${25+spread} 2q3.5 2.3 4.5 7 M${32+spread} -2q5.8 4.5 6.9 12`,null,INK,2);
  ctx.restore();
}

function pauseDots(ctx,professor,age) {
  if (!(age>=0 && age<1)) return;
  ctx.save();
  ctx.globalAlpha=Math.min(1,(1-age)/.15);
  ctx.fillStyle=INK;
  for (const x of [162,171,180]) {
    ctx.beginPath();
    ctx.arc(professor.x+x,professor.y+47,2.4,0,Math.PI*2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawScene(ctx, images, meta, view) {
  const {parts,ball,professor,trail,scratches={},effects={}}=view;
  const draw=(name,angle=parts[name].angle,dx=0,dy=0)=>sprite(ctx,images[name],parts[name],angle,dx,dy);
  ctx.save();
  ctx.lineJoin='round';
  ctx.lineCap='round';
  ctx.drawImage(images.bg_lab,0,0,...meta.canvas);
  platform(ctx,meta.supports.domino_stand,0);
  platform(ctx,meta.supports.slider_stand,ring(effects.kick,2.5,48,.3));
  if (!view.hideProfessor && professor.stool) steps(ctx);
  trails(ctx,trail);
  if (!view.hideProfessor) {
    const pose=professor.pose.startsWith('prof_') ? professor.pose : 'prof_'+professor.pose;
    ctx.drawImage(images[pose],professor.x,professor.y,meta.professor.width,meta.professor.height);
    if (pose==='prof_duck') pauseDots(ctx,professor,effects.duck);
  }

  draw('chute');
  draw('ramp_ratchet_plate');
  scratch(ctx,images.notch_scratch,meta.snaps,'ramp',scratches.ramp);
  draw('ramp');
  draw('slider_rail');
  scratch(ctx,images.notch_scratch,meta.snaps,'slider',scratches.slider);
  const spring=ring(effects.slider_block,3,55,.28);
  draw('slider_block',0,0,spring);
  shelf(ctx,images.high_shelf,parts.high_shelf,effects.high_shelf);
  const binShift=ring(effects.side_bin,4,45,.45);
  draw('side_bin',0,binShift);
  draw('domino_a',view.domino_a || 0);
  draw('domino_b',view.domino_b || 0);
  draw('bell',ring(effects.bell,11,42,.85));
  bellLines(ctx,parts.bell,effects.bell);
  if (view.pipeOpen) {
    openCover(ctx,images.pair_pipe_cover,parts.pair_pipe_cover);
    draw('pair_funnel');
  } else draw('pair_pipe_cover');
  capsule(ctx,images.capsule,parts.capsule,ball);
  if (view.binEntered) {
    const bin=parts.side_bin;
    drawBinFront(ctx,images.side_bin,bin.x+binShift,bin.y,bin.width,bin.height);
  }
  if (view.jammed && ball) {
    ctx.save();
    ctx.translate(ball.x,ball.y);
    paint(ctx,'M15 -19l2.6 -5.1 M20 -15l5.7 -3 M22 -9l3.8 .4',null,PENCIL,2);
    ctx.restore();
  }
  draw('ramp_hinge_lever',parts.ramp_hinge_lever.angle+(view.hintAngle || 0),0,view.hover==='ramp' ? -2 : 0);
  draw('slider_knob',0,0,spring+(view.hover==='slider' ? -2 : 0));
  if (view.storyTarget==='bell') {
    const bell = parts.bell, x = bell.x+33, y = bell.y-34;
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(-.028);
    paint(ctx,'M0 1L125 0l1 24-86 1-9 8 1-8-32 1Z','#fff2cb',PENCIL,1.8);
    ctx.fillStyle = INK;
    ctx.font = 'bold 16px "Malgun Gothic", sans-serif';
    ctx.fillText('목표 · 배달 벨',12,18);
    ctx.restore();
  }
  ctx.restore();
}
