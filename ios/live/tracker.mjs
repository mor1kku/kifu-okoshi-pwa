import { Position, Square, handPieceTypes, formatKIFMove } from 'tsshogi';

const squares = Square.all;
const hirate = new Position();
const initial = squares.map(s => hirate.board.at(s)?.sfen || '');
const mean = list => list.reduce((s, v) => s + v, 0) / list.length;
const level = (list, q) => list.slice().sort((a,b) => a-b)[Math.floor(q * list.length)];

// 縦横それぞれ、等間隔の内側8本を探す。駒台や外枠の太さは問わない。
function lines(image, w, h, vertical) {
  const n = vertical ? w : h, length = vertical ? h : w;
  const scores = new Float32Array(n), d = vertical ? 2 : 2*w;
  for (let j = 0; j < length; j += 2) {
    for (let i = 2, k = vertical ? j*w+2 : 2*w+j; i < n-2; i++, k += vertical ? 1 : w) {
      const a = image[k-d]-image[k], b = image[k+d]-image[k];
      scores[i] += Math.max(0, Math.min(a, b)) + .16*Math.abs(a-b);
    }
  }
  const peaks = [];
  for (let i=2; i<n-2; i++) if (scores[i]>=scores[i-1] && scores[i]>scores[i+1] && scores[i]>length*.9) peaks.push(i);
  peaks.sort((a,b)=>scores[b]-scores[a]);
  const candidates = [], strong = peaks.slice(0,65);
  for (const a of strong) for (const b of strong) {
    const step=(b-a)/7, start=a-step;
    if (step<16 || start < -2 || b+step>n+2 || step>Math.min(w,h)*.15) continue;
    let sum=0, worst=Infinity, best=0;
    for (let m=1; m<=8; m++) {
      const i=Math.round(start+m*step);
      const score=Math.max(scores[i], scores[i-1]*.86, scores[i+1]*.86);
      sum+=score; worst=Math.min(worst,score); best=Math.max(best,score);
    }
    candidates.push({ start:Math.max(0,start), step, score:(sum-best+worst*5)/length });
  }
  const result=[];
  for (const axis of candidates.sort((a,b)=>b.score-a.score)) {
    if (result.every(o=>Math.abs(o.start-axis.start)>4 || Math.abs(o.step-axis.step)>1)) result.push(axis);
    if (result.length===14) break;
  }
  return result;
}

const side=14, size=side*side;
function features(image,w,h,box) {
  const cells=[], weights=[];
  for (let i=0;i<81;i++) {
    const x=box.x+(i%9+.5)*box.dx, y=box.y+(Math.floor(i/9)+.5)*box.dy;
    const values=new Uint8Array(size);
    for (let t=0;t<side;t++) {
      const row=Math.min(h-1,Math.floor(y+((t+.5)/side-.5)*.72*box.dy))*w;
      for(let s=0;s<side;s++) values[t*side+s]=image[row+Math.min(w-1,Math.floor(x+((s+.5)/side-.5)*.66*box.dx))];
    }
    const background=values.slice().sort()[Math.floor(size*.8)];
    const cutoff=Math.min(90,background-61);
    let mass=0;
    for (let j=0;j<size;j++) {
      values[j]=Math.max(0,Math.min(255,(cutoff-values[j])*8+70));
      mass+=values[j];
    }
    cells.push(values); weights.push(mass/(255*size));
  }
  return {cells,weights};
}

function distance(a,b) {
  let sum=0;
  for(let i=0;i<size;i++) sum+=Math.abs(a[i]-b[i]);
  let best=sum/size;
  if(best>25) for (const delta of [-side,side,-1,1]) {
    let shifted=0;
    for(let j=1;j<side-1;j++) for(let i=j*side+1;i<(j+1)*side-1;i++) shifted+=Math.abs(a[i]-b[i+delta]);
    best=Math.min(best,shifted/((side-2)**2)+3);
  }
  return best/255;
}

export function findBoard(image,w,h) {
  const xs=lines(image,w,h,true), ys=lines(image,w,h,false);
  let best=null;
  for (const x of xs) for (const y of ys) {
    if (y.step/x.step<.88 || y.step/x.step>1.25) continue;
    const box={x:x.start,y:y.start,dx:x.step,dy:y.step};
    const {cells,weights}=features(image,w,h,box);
    const occupied=weights.filter((_,i)=>initial[i]), empty=weights.filter((_,i)=>!initial[i]);
    const ink=level(occupied,.5), base=level(empty,.85);
    if (ink<.036 || base>ink*.34 || Math.min(...occupied)<Math.max(.013,base*1.1,ink*.20) ||
        empty.filter(v=>v>ink*.55).length>3) continue;
    const variation=mean([18,54].flatMap(i=>Array.from({length:8},(_,j)=>distance(cells[i+j],cells[i+j+1]))));
    if (variation>ink*.95) continue;
    const score=(x.score+y.score)/(1+variation/ink+base/ink);
    if (!best || score>best.score) best={box,score,ink,cells};
  }
  return best;
}

function options(p) {
  const moves=[];
  const fromList=[...p.board.listSquaresByColor(p.color), ...handPieceTypes.filter(t=>p.hand(p.color).count(t)>0)];
  for(const from of fromList) for(const to of squares) {
    const m=p.createMove(from,to);
    if (!m) continue;
    const piece=from instanceof Square ? p.board.at(from) : m.pieceType;
    for (const move of from instanceof Square && piece.isPromotable() ? [m,m.withPromote()] : [m]) {
      if (!p.isValidMove(move)) continue;
      p.doMove(move);
      const code=p.board.at(to).sfen;
      p.undoMove(move);
      moves.push({move, from:from.index ?? -1,to:to.index,code});
    }
  }
  return moves;
}

export class Tracker {
  constructor(side='auto') {
    this.position=new Position(); this.orientation=side; this.moves=[]; this.pending=null;
    this.box=null; this.lastSearch=-1; this.status='初期配置を探しています';
    this.templates=new Map(); this.reverseTemplates=new Map(); this.frameCount=0; this.skipped=0;
  }
  setup(board,w,h) {
    this.box=board.box; this.w=w; this.h=h; this.ink=board.ink;
    for (let i=0;i<81;i++) {
      if(!initial[i]) continue;
      if(!this.templates.has(initial[i])) this.templates.set(initial[i],[]);
      this.templates.get(initial[i]).push(board.cells[i]);
      if(!this.reverseTemplates.has(initial[i])) this.reverseTemplates.set(initial[i],[]);
      this.reverseTemplates.get(initial[i]).push(board.cells[80-i].slice().reverse());
    }
    this.legal=options(this.position);
    this.status='初期配置を検出しました。初手を待っています';
  }
  skip(message) {
    this.pending=null; this.replyEvidence=null; this.status=message; this.skipped++;
  }
  // 打った直後に応手まで映ったときは、先に見えた相手駒の移動も根拠にする。
  pairedDrop(first,filled,weights,cost,codes,time) {
    if(first.from>=0 || first.fit>this.ink*.55 || !this.replyEvidence || time-this.replyEvidence.time>.3) return null;
    const {from,to}=this.replyEvidence;
    if(filled[from] || !filled[to] || first.to===to || first.to===from || codes[to]) return null;
    if(cost(to,codes[from])>this.ink*.95 || weights[to]<this.ink*.55) return null;
    const next=this.position.clone();
    if(!next.doMove(first.move)) return null;
    const move=next.createMove(squares[from],squares[to]);
    if(!move || !next.isValidMove(move) || next.isValidMove(move.withPromote())) return null;
    // 周辺の弱い光は許容し、ほかの駒の出入りがあれば確定しない。
    for(let i=0;i<81;i++) {
      if(i===from || i===to || i===first.to || filled[i]===!!codes[i]) continue;
      if(codes[i] || weights[i]>this.ink*.45 || Math.abs(i-to)!==1) return null;
    }
    return move;
  }
  replyConfirmed(first,filled,cost,codes) {
    if(first.from<0) return false;
    const missing=[], added=[];
    for(let i=0;i<81;i++) {
      if(i===first.from || i===first.to) continue;
      if(codes[i] && !filled[i]) missing.push(i);
      if(!codes[i] && filled[i]) added.push(i);
    }
    const next=this.position.clone();
    next.doMove(first.move);
    if(!missing.length && added.length===1 && first.fit<this.ink*.6) {
      return handPieceTypes.some(type=>{
        if(!next.hand(next.color).count(type)) return false;
        const drop=next.createMove(type,squares[added[0]]);
        if(!drop || !next.isValidMove(drop)) return false;
        next.doMove(drop);
        const fit=cost(added[0],next.board.at(drop.to).sfen);
        next.undoMove(drop);
        return fit<this.ink*.9;
      });
    }
    if(missing.length!==1 || added.length>1) return false;
    if(next.board.at(squares[missing[0]])?.color!==next.color) return false;
    if(!added.length) {
      if(first.fit<this.ink*.7) return true;
      // 2手が重なり、直前の移動先がもう相手の駒に置き換わったケース。
      const take=next.createMove(squares[missing[0]],squares[first.to]);
      return take && next.isValidMove(take) && cost(first.to,codes[missing[0]])<this.ink*.6;
    }
    if(first.fit>this.ink*.85) return false;
    const reply=next.createMove(squares[missing[0]],squares[added[0]]);
    return reply && next.isValidMove(reply) && cost(added[0],codes[missing[0]])<this.ink*.95;
  }
  feed(image,w,h,time) {
    if(image.length!==w*h || w<1 || h<1 || !Number.isFinite(time)) throw Error('画像サイズまたは時刻が不正です');
    this.frameCount++;
    if(!this.box) {
      if(time-this.lastSearch<.22) return;
      this.lastSearch=time;
      const found=findBoard(image,w,h);
      if(found) this.setup(found,w,h);
      else this.status='盤を検出できません。平手の初期配置・盤の大きさ・映像の共有制限を確認してください';
      return;
    }
    if(w!==this.w || h!==this.h) return this.skip('画面の向きやサイズを元に戻してください');
    const {cells,weights}=features(image,w,h,this.box);
    const filled=weights.map(v=>v>Math.max(.019,this.ink*.35));
    const codes=squares.map(s=>this.position.board.at(s)?.sfen || '');
    if(this.orientation==='auto') {
      const missing=initial.map((c,i)=>c&&!filled[i]?i:-1).filter(i=>i>=0);
      if(!missing.length && !filled.some((v,i)=>v&&!initial[i])) this.guess=null;
      if(missing.length===1) this.guess=missing[0]<27?'gote':'sente';
      if(!this.guess && missing.length>1) return this.skip('先後を判定できません。下側の手番を指定してやり直してください');
    }
    const flip=this.orientation==='gote' || (this.orientation==='auto' && this.guess==='gote');
    if(flip) {
      cells.reverse(); weights.reverse(); filled.reverse();
      for(const cell of cells) cell.reverse();
    }
    let wrong=0;
    for(let i=0;i<81;i++) if(Boolean(codes[i])!==filled[i]) wrong++;
    if (wrong>4) return this.skip('盤面が途切れました。映像が黒い、別の場面、または局面が飛んだ可能性があります');
    const costs=new Map();
    const cost=(i,c)=>{
      if(!c) return weights[i];
      const key=i+c;
      if(!costs.has(key)) {
        const templates=(flip ? this.reverseTemplates : this.templates).get(c);
        costs.set(key,templates ? Math.min(...templates.map(t=>distance(cells[i],t))) : this.ink*.65);
      }
      return costs.get(key);
    };
    const candidates=[];
    // 広告や解説への切り替わりを、動いていない駒の字形でも検査する。
    let inconsistent=0;
    for(let i=0;i<81;i++) if(codes[i] && filled[i] && cost(i,codes[i])>this.ink*.96) inconsistent++;
    if(inconsistent>6) return this.skip('盤面の位置、または駒の見た目が変わりました');
    if(wrong>=2 && wrong<=3) {
      const gone=[], arrived=[];
      for(let i=0;i<81;i++) {
        if(codes[i] && !filled[i]) gone.push(i);
        if(!codes[i] && weights[i]>this.ink*.55) arrived.push(i);
      }
      if(gone.length===1 && arrived.length===1 && this.position.board.at(squares[gone[0]]).color!==this.position.color)
        this.replyEvidence={from:gone[0],to:arrived[0],time};
    } else if(!wrong) this.replyEvidence=null;
    for (const option of this.legal) {
      const {from,to,code}=option;
      if(!filled[to] || (from>=0 && filled[from])) continue;
      const remaining=wrong-(from>=0?1:0)-(codes[to]?0:1);
      if(remaining>2 && !(from<0 && this.replyEvidence)) continue;
      const fit=cost(to,code);
      const gain=cost(to,codes[to])-fit + (from<0 ? .35*weights[to] : cost(from,codes[from])-weights[from]);
      if(gain<this.ink*.34 || fit>this.ink*1.12) continue;
      candidates.push({...option, gain, fit, remaining});
    }
    candidates.sort((a,b)=>b.gain-a.gain);
    const first=candidates[0];
    if(!first) {
      this.pending=null;
      if(wrong) { this.skipped++; this.status='着手の確定を待っています。盤面と候補が一致しません'; }
      else this.status=this.moves.length?'追跡中':'初手を待っています';
      return;
    }
    const margin=first.gain-(candidates[1]?.gain??0);
    if(margin<this.ink*.055) return this.skip('複数の候補があり、確定を待っています');
    const usi=first.move.usi;
    if(this.pending?.usi!==usi) this.pending={usi,time,count:0};
    this.pending.count++;
    const clearMove=first.from>=0 && first.remaining===0 && first.fit<this.ink*.52 &&
      weights[first.from]<this.ink*.11 && margin>this.ink*.36 && inconsistent<=1;
    const paired=first.remaining>=2 && margin>this.ink*.2 && this.pairedDrop(first,filled,weights,cost,codes,time);
    if(!paired && ((this.pending.count<2 && !clearMove) || (first.remaining>0 && !this.replyConfirmed(first,filled,cost,codes)))) return;
    const label=formatKIFMove(first.move);
    if (!this.position.doMove(first.move)) throw Error('合法手を適用できません');
    this.moves.push({usi,label,time:this.pending.time,review:first.remaining>0 || first.fit>this.ink*.50 || margin<this.ink*.22});
    if(paired) {
      if(!this.position.doMove(paired)) throw Error('応手を適用できません');
      this.moves.push({usi:paired.usi,label:formatKIFMove(paired),time,review:true});
    }
    this.replyEvidence=null;
    this.orientation=flip?'gote':'sente';
    const templates=flip ? this.reverseTemplates : this.templates;
    if(!templates.has(first.code)) templates.set(first.code,[cells[first.to]]);
    this.pending=null; this.legal=options(this.position); this.status='追跡中';
  }
}
