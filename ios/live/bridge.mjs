import {Tracker} from './tracker.mjs';

// JavaScriptCore にはブラウザの atob がない。画像は1フレームごとに破棄する。
const table=new Uint8Array(128);
for (const [i,char] of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].entries()) table[char.charCodeAt(0)]=i;
function pixels(text,n) {
  if(text.length!==4*Math.ceil(n/3)) throw Error('画像データの長さが一致しません');
  const result=new Uint8Array(n);
  for(let i=0,j=0;i<text.length;i+=4) {
    const v=(table[text.charCodeAt(i)]<<18)|(table[text.charCodeAt(i+1)]<<12)|
      (table[text.charCodeAt(i+2)]<<6)|table[text.charCodeAt(i+3)];
    result[j++]=v>>16; result[j++]=v>>8; result[j++]=v;
  }
  return result;
}

let tracker;
export function start(side) { tracker=new Tracker(side); }
export function feed(text,w,h,time) {
  const count=tracker.moves.length;
  tracker.feed(pixels(text,w*h),w,h,time);
  return JSON.stringify({status:tracker.status,orientation:tracker.orientation,boardFound:!!tracker.box,
    skipped:tracker.skipped,move:tracker.moves.length>count ? tracker.moves.at(-1) : null});
}
