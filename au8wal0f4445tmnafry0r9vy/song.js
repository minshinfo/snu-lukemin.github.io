// 「빌려 온 저녁」 — 윤이 밤에게 불러 주던 노래 (B). 누를 때만 울려요.
(function(){
const D={"bass": [48, 48, 47, 47, 46, 46, 45, 45, 44, 44, 43, 43, 44, 44, 41, 43, 48, 48, 46, 46, 45, 45, 50, 48, 46, 46, 44, 44, 43, 43, 48, 48], "inner": [[55, 64], [55, 67], [55, 62], [55, 62], [64, 72], [64, 72], [65, 69], [65, 72], [65, 72], [65, 72], [64, 72], [65, 71], [63, 68], [60, 68], [62, 68], [62, 67], [60, 64], [60, 67], [62, 67], [62, 67], [61, 69], [64, 69], [65, 69], [65, 74], [69, 74], [69, 74], [65, 72], [65, 72], [64, 72], [62, 71], [64, 67], [64, 67]], "mel": [[0, 67, 2], [2, 76, 3], [5, 74, 1], [6, 72, 2], [8, 74, 2], [10, 71, 1], [11, 72, 1], [12, 74, 2], [14, 79, 2], [16, 79, 3], [19, 77, 1], [20, 76, 2], [22, 72, 2], [24, 72, 2], [26, 77, 3], [29, 76, 1], [30, 77, 2], [32, 84, 3], [35, 82, 1], [36, 80, 2], [38, 79, 2], [40, 76, 3], [43, 77, 1], [44, 74, 2], [46, 71, 2], [48, 72, 2], [50, 68, 1], [51, 72, 1], [52, 75, 4], [56, 77, 2], [58, 74, 2], [60, 71, 4], [64, 67, 2], [66, 76, 3], [69, 74, 1], [70, 72, 2], [72, 74, 2], [74, 70, 1], [75, 72, 1], [76, 74, 2], [78, 79, 2], [80, 79, 3], [83, 76, 1], [84, 73, 2], [86, 76, 2], [88, 77, 2], [90, 76, 1], [91, 74, 1], [92, 81, 4], [96, 86, 3], [99, 84, 1], [100, 82, 2], [102, 81, 2], [104, 84, 3], [107, 82, 1], [108, 80, 2], [110, 77, 2], [112, 76, 2], [114, 79, 2], [116, 77, 3], [119, 74, 1], [120, 76, 3], [123, 74, 1], [124, 72, 4]], "names": ["C", "C", "G/B", "G/B", "C7/Bb", "C7/Bb", "F/A", "F/A", "Fm/Ab", "Fm/Ab", "C/G", "G7", "Ab", "Ab", "D\u00f87/F", "G", "C", "C", "Gm/Bb", "Gm/Bb", "A7", "A7", "Dm", "Dm/C", "Bbmaj7", "Bbmaj7", "Fm/Ab", "Fm/Ab", "C/G", "G7", "C", "C"]};
let ac,playing=false,t0=0,E=60/63/2;
function verb(){const len=ac.sampleRate*2.6,b=ac.createBuffer(2,len,ac.sampleRate);for(let c=0;c<2;c++){const x=b.getChannelData(c);for(let i=0;i<len;i++)x[i]=(Math.random()*2-1)*Math.pow(1-i/len,3.2)}const v=ac.createConvolver();v.buffer=b;return v}
const hz=m=>440*Math.pow(2,(m-69)/12);
function keys(out,m,t,dur,g){ // 부드러운 전자피아노 — 화음이 바뀌면 0.1초 안에 놓음
  [[1,1],[2,.28],[3,.08]].forEach(([h,a])=>{const o=ac.createOscillator(),e=ac.createGain();o.frequency.value=hz(m)*h;o.type='sine';
  e.gain.setValueAtTime(0,t);e.gain.linearRampToValueAtTime(g*a,t+.012);e.gain.exponentialRampToValueAtTime(g*a*.35,t+Math.min(.5/h,dur));
  e.gain.setValueAtTime(g*a*.3,t+dur);e.gain.exponentialRampToValueAtTime(.0001,t+dur+.1);
  o.connect(e).connect(out);o.start(t);o.stop(t+dur+.15)});
}
function voice(out,m,t,dur,g){ // 선율: 부드러운 관악 느낌
  const o=ac.createOscillator(),o2=ac.createOscillator(),e=ac.createGain(),f=ac.createBiquadFilter(),lfo=ac.createOscillator(),lg=ac.createGain();
  o.type='triangle';o2.type='sine';o.frequency.value=hz(m);o2.frequency.value=hz(m)*2;
  lfo.frequency.value=5;lg.gain.value=hz(m)*.004;lfo.connect(lg);lg.connect(o.frequency);
  f.type='lowpass';f.frequency.value=2200;
  const g2=ac.createGain();g2.gain.value=.15;o2.connect(g2).connect(f);
  e.gain.setValueAtTime(0,t);e.gain.linearRampToValueAtTime(g,t+.06);e.gain.setValueAtTime(g*.85,t+Math.max(.07,dur-.08));e.gain.linearRampToValueAtTime(0,t+dur+.05);
  o.connect(f).connect(e).connect(out);[o,o2,lfo].forEach(x=>{x.start(t);x.stop(t+dur+.1)});
}
function tm(x){ // 8분음표 위치 → 시간 (마지막 두 마디 리타르단도)
  const r=i=>i<112?1:1+((i-112)/16)*.55;let t=0,i=0;for(;i+1<=x;i++)t+=E*r(i);return t+(x-i)*E*r(i)}
function melHas(m,x0,x1){return D.mel.some(([s,p,d])=>p===m&&s<x1&&s+d>x0)}
function play(){
  ac=ac||new AudioContext();const T=ac.currentTime+.15;t0=T;
  const dry=ac.createGain(),wet=ac.createGain(),v=verb();dry.gain.value=.8;wet.gain.value=.28;
  const bus=ac.createGain();bus.connect(dry).connect(ac.destination);bus.connect(v).connect(wet).connect(ac.destination);
  for(let i=0;i<32;i++){const s=i*4,e=s+4,b=D.bass[i],[te,al]=D.inner[i];
    const tail=i===31?3:0, hit=(m,k,g)=>{ // 선율과 같은 음이면 한 옥타브 내리고, 너무 낮으면 뺌
      const x=s+k;if(melHas(m,x,e)){m-=12;if(m<=b+2)return}
      keys(bus,m,T+tm(x),tm(e)-tm(x)+tail-(i===29?.1:0),g)};
    let pat,low=false;
    if(i<16)      pat=[[1,te],[2,al],[3,te]];
    else if(i<24){pat=[[1,te],[1.5,al],[2,te],[3,al],[3.5,te]];low=true}
    else if(i<28){pat=[[0,te],[0,al],[0,te+12],[2,te],[2,al],[2,te+12]];low=true}
    else if(i<30) pat=[[1,te],[2,al],[3,te]];
    else if(i===30)pat=[[0,te],[0,al]];
    else          pat=[[0,te],[0,al],[0,b+12]];
    keys(bus,b,T+tm(s),tm(e)-tm(s)+tail-(i===29?.1:0),.16);
    if(low)keys(bus,b-12,T+tm(s),tm(e)-tm(s),.09);
    pat.forEach(([k,m])=>hit(m,k,i>=24&&i<28?.06:.075));
  }
  D.mel.forEach(([s,m,d])=>voice(bus,m,T+tm(s),tm(s+d)-tm(s)+(s>=124?1.8:0),.12));
  playing=true;
  const end=tm(128)+3;
  setTimeout(()=>{playing=false;SONG.onend&&SONG.onend()},(end+.5)*1000);
}
window.SONG={play(){if(!playing)play()},get playing(){return playing},onend:null};
})();
