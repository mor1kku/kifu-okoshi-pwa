import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Position,Square} from 'tsshogi';
import {Tracker} from '../ios/live/tracker.mjs';
import * as bridge from '../ios/live/bridge.mjs';

const w=760,h=430;
function image(p, reverse=false) {
  const bytes=new Uint8Array(w*h).fill(30);
  for(let y=0;y<=360;y++) for(let x=0;x<=324;x++)
    bytes[(y+26)*w+x+101]= x%36===0 || y%40===0 ? 65:222;
  for(const s of Square.all) {
    const piece=p.board.at(s);
    if(!piece) continue;
    const index=reverse?80-s.index:s.index;
    const cx=101+(index%9)*36+18, cy=26+Math.floor(index/9)*40+20;
    const direction=(piece.color==='black')!==reverse?1:-1;
    for(let y=-10;y<=10;y++) for(let x=-9;x<=9;x++) {
      if(Math.abs(x)<2 || Math.abs(y+6)<2 || (piece.type!=='pawn' && y>=6))
        bytes[(cy+y*direction)*w+cx+x]=12;
    }
  }
  return bytes;
}

for(const reverse of [false,true]) test('横長映像の端の盤を検出し、先後と指し手を照合 '+reverse,()=>{
  const p=new Position(), tracker=new Tracker();
  tracker.feed(image(p,reverse),w,h,0);
  assert.ok(tracker.box);
  let t=.3;
  const usis=['7g7f','3c3d','2g2f','8c8d'];
  for(const usi of usis) {
    assert.ok(p.doMove(p.createMoveByUSI(usi)));
    for(let i=0;i<3;i++) tracker.feed(image(p,reverse),w,h,t+=.1);
  }
  assert.equal(tracker.orientation,reverse?'gote':'sente');
  assert.deepEqual(tracker.moves.map(m=>m.usi),usis);
  assert.equal(tracker.moves[0].label,'７六歩(77)');
  for(let i=0;i<5;i++) tracker.feed(new Uint8Array(w*h),w,h,t+=.1);
  assert.equal(tracker.moves.length,4); assert.match(tracker.status,/途切れ/);
  tracker.feed(image(p),h,w,t+.5); assert.match(tracker.status,/向き/);
});

test('途中局面と黒い映像から初期配置や指し手を作らない',()=>{
  const p=new Position(); p.doMove(p.createMoveByUSI('7g7f'));
  bridge.start('auto');
  for (const frame of [new Uint8Array(w*h),image(p)]) {
    const result=JSON.parse(bridge.feed(Buffer.from(frame).toString('base64'),w,h,frame[0]));
    assert.equal(result.boardFound,false);assert.equal(result.move,null);
  }
  assert.throws(()=>bridge.feed('AA',w,h,1),/長さ/);
});

test('JSCore用の受け渡しで同じ手を二重に数えない',()=>{
  const p=new Position();
  bridge.start('auto');
  const feed=t=>JSON.parse(bridge.feed(Buffer.from(image(p)).toString('base64'),w,h,t));
  assert.equal(feed(0).boardFound,true);
  p.doMove(p.createMoveByUSI('2g2f'));
  const rows=[feed(.3),feed(.4),feed(.5)].filter(row=>row.move);
  assert.deepEqual(rows.map(r=>r.move.usi),['2g2f']);
});
