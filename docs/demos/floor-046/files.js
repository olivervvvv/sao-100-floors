// 第 46 層｜模型檔讀取：經共用資產載入器（#684），路徑寫法不變（例如 'models/bixi.glb'）。
// asset-manifest.json 有登記的檔案從資產倉讀（本機預覽仍優先用磁碟上的檔案）；沒登記的照舊讀主倉。
import { createAssets } from '../../shared/assets/assets.js';

const TOTAL = 17;   // 本層自己的模型數，只用來顯示載入進度
let done = 0;
const box = () => document.getElementById('msg');
// 「重試」按鈕要能點：#msg 平常不收滑鼠事件，而且壓在開始畫面（#overlay，z-index 10）底下
function clickable(on) { const m = box(); if (m) { m.style.pointerEvents = on ? 'auto' : ''; m.style.zIndex = on ? '20' : ''; } }
let retryWait = null;   // 有人在等「重試」時不為 null；這段期間不覆寫 #msg，免得把按鈕蓋掉
function tell(text) { const m = box(); if (m && !retryWait) { m.textContent = text; m.hidden = false; } }

export const assets = createAssets({
  base: import.meta.url, manifest: './asset-manifest.json', maxWaitMs: 90000,
  onWait: ({ seconds }) => tell(`下載人數較多，約 ${Math.ceil(seconds)} 秒後自動重試…`),
});

// 被限流而放棄時，顯示要等多久並給「重試」按鈕；按下後重新要同一個檔案。
// 同時有多個模型在等（world.js 用 Promise.all 一次載 16 個）時共用同一個按鈕：按一次，全部一起放行。
function askRetry(seconds) {
  if (retryWait) return retryWait;
  retryWait = new Promise((resolve) => {
    const finish = () => { retryWait = null; clickable(false); resolve(); };
    const m = box(); if (!m) { setTimeout(finish, seconds * 1000); return; }
    m.textContent = `下載人數過多，約 ${Math.max(1, Math.ceil(seconds / 60))} 分鐘後再試。`;
    const b = document.createElement('button'); b.type = 'button'; b.textContent = '重試'; b.style.cssText = 'margin-left:10px;pointer-events:auto';
    b.addEventListener('click', () => { b.remove(); finish(); tell('重新下載中…'); }, { once: true });
    m.append(b); m.hidden = false; clickable(true);
  });
  return retryWait;
}

export async function loadGlb(loader, path) {
  for (;;) {
    try {
      const gltf = await loader.parseAsync(await assets.bytes(path), '');
      done += 1; tell(`載入模型 ${Math.min(done, TOTAL)}／${TOTAL}`);
      return gltf;
    } catch (e) {
      if (!(e && e.retryAfterSeconds > 0)) { clickable(false); tell('模型載入失敗，請重新整理頁面再試。'); throw e; }
      await askRetry(e.retryAfterSeconds);
    }
  }
}

export function loadingDone() { const m = box(); if (m) m.hidden = true; clickable(false); }
