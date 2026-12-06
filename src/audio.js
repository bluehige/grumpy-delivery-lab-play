// All sounds originate in the browser, after a gesture unlocks its audio context.
export function createAudio(initialMuted) {
  let context, master, noise, rolling;
  let muted = initialMuted;
  function unlock() {
    if (!context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      context = new Context();
      master = context.createGain();
      master.gain.value = muted ? 0 : .55;
      master.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }
  function voice(source, length, volume, delay = 0) {
    const start = context.currentTime + delay;
    const env = context.createGain();
    env.gain.setValueAtTime(.0001, start);
    env.gain.exponentialRampToValueAtTime(volume, start + .004);
    env.gain.exponentialRampToValueAtTime(.0001, start + length);
    source.connect(env).connect(master);
    source.onended = () => { source.disconnect(); env.disconnect(); };
    source.start(start);
    source.stop(start + length + .01);
  }
  function tone(hz, endHz, length, volume, wave = 'sine', delay = 0) {
    const osc = context.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(hz, context.currentTime + delay);
    osc.frequency.exponentialRampToValueAtTime(endHz, context.currentTime + delay + length);
    voice(osc, length, volume, delay);
  }
  function stopRoll() {
    if (!rolling) return;
    rolling.stop();
    rolling = null;
  }
  function play(name) {
    if (name === 'roll_stop') { stopRoll(); return; }
    if (!context || muted || context.state !== 'running') return;
    switch (name) {
      case 'roll': {
        stopRoll();
        const source = context.createBufferSource(), filter = context.createBiquadFilter();
        const gain = context.createGain();
        source.buffer = noise; source.loop = true;
        filter.type = 'bandpass'; filter.frequency.value = 240; filter.Q.value = 1.4;
        gain.gain.value = .12;
        source.connect(filter).connect(gain).connect(master);
        source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
        source.start();
        rolling = source;
        break;
      }
      case 'lever': tone(1340, 340, .043, .19, 'triangle'); tone(460, 240, .038, .13, 'square', .038); break;
      case 'knob': tone(330, 94, .085, .32, 'triangle'); break;
      case 'bounce': tone(320, 118, .16, .24, 'triangle'); break;
      case 'domino_a': case 'domino_b':
        tone(name === 'domino_a' ? 740 : 610, 220, .051, .23, 'triangle'); tone(155, 100, .068, .15); break;
      case 'bell':
        for (const [freq, length, gain] of [[690,.98,.27],[1770,.59,.10],[2840,.23,.052]]) tone(freq, freq*.998, length, gain);
        break;
      case 'side_bin': tone(225, 211, .43, .26); tone(538, 480, .22, .14, 'triangle'); break;
      case 'high_shelf':
        [0,.056,.127,.2].forEach((delay,i) => tone(890-i*90, 420, .046, .13, 'triangle', delay)); break;
      case 'grumble': tone(141, 78, .19, .12, 'sawtooth'); tone(103, 82, .14, .08, 'triangle', .18); break;
      case 'snack': tone(210, 116, .11, .12, 'triangle'); break;
    }
  }
  return {unlock,play,setMuted(value) {
    muted = value;
    if (master) master.gain.setTargetAtTime(muted ? 0 : .55, context.currentTime, .012);
    if (muted) stopRoll();
  }};
}
