import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';

const license=await readFile('node_modules/tsshogi/LICENSE','utf8');
await build({
  entryPoints:['ios/live/bridge.mjs'], bundle:true, platform:'browser', format:'iife', globalName:'KifuLive',
  target:'safari17', charset:'utf8', minify:true, banner:{js:'/*! tsshogi\n'+license+'\n*/'},
  outfile:'ios/KifuCaptureProbe/LiveEngine.js',
});
