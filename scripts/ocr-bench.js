// On-device OCR accuracy benchmark. Run with the Playwright MCP tool `browser_run_code_unsafe`
// (filename: scripts/ocr-bench.js) against the dev server, after copying the fixtures:
//   mkdir public/__test-ocr && cp .test-audio/screenshot2.png .test-audio/basstabs*.txt public/__test-ocr/
// (delete public/__test-ocr afterwards). Scores notes (string:fret per beat, LCS-aligned)
// of OCR → parser against the parsed .txt: the creator's screenshot, plus each tab rendered
// in several fonts and as a "photo" (tilted 2°, grey paper, noise).
async (page) => {
  await page.goto('http://localhost:5317');
  await page.waitForFunction(() => window.__tvOcr, null, { timeout: 30000 });
  return await page.evaluate(async () => {
    const { read, parse } = window.__tvOcr;
    const seq = (text) => {
      const t = parse(text).tracks[0];
      return t ? t.bars.flatMap((b) => b.beats.map((bt) => bt.notes.map((n) => n.string + ':' + n.fret).sort().join('+'))) : [];
    };
    const score = (truth, got) => {
      const n = truth.length, m = got.length;
      const d = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
      for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = truth[i - 1] === got[j - 1] ? d[i - 1][j - 1] + 1 : Math.max(d[i - 1][j], d[i][j - 1]);
      return { truth: n, ok: d[n][m], missed: n - d[n][m], extra: m - d[n][m] };
    };
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const render = async (text, font, size, photo) => {
      const lines = text.replace(/\r/g, '').split('\n');
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d');
      ctx.font = `${size}px ${font}`;
      const w = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width))) + 80;
      const h = lines.length * size * 1.35 + 80;
      c.width = w; c.height = h;
      ctx.fillStyle = photo ? '#d8d2c4' : '#fff';
      ctx.fillRect(0, 0, w, h);
      if (photo) { ctx.translate(w / 2, h / 2); ctx.rotate((2 * Math.PI) / 180); ctx.translate(-w / 2, -h / 2) }
      ctx.fillStyle = photo ? '#2a2a3a' : '#000';
      ctx.font = `${size}px ${font}`;
      ctx.textBaseline = 'top';
      lines.forEach((l, i) => ctx.fillText(l, 40, 40 + i * size * 1.35));
      if (photo) {
        const img = ctx.getImageData(0, 0, w, h);
        for (let i = 0; i < img.data.length; i += 4) {
          const nz = (rand() - 0.5) * 40 + ((i / 4) % w) / w * 30
          for (let k = 0; k < 3; k++) img.data[i + k] = Math.max(0, Math.min(255, img.data[i + k] + nz))
        }
        ctx.putImageData(img, 0, 0);
      }
      return await new Promise((res) => c.toBlob(res, 'image/png'));
    };
    const results = {};
    const truth14 = await (await fetch('/__test-ocr/basstabs14.txt')).text();
    const r = await read(await (await fetch('/__test-ocr/screenshot2.png')).blob());
    results['screenshot2 (vs basstabs14)'] = { ...score(seq(truth14), seq(r.text)), ms: r.debug.ms };
    const files = ['basstabs1', 'basstabs4', 'basstabs13', 'basstabs14', 'basstabs15'];
    const variants = [['Courier New', 20, false], ['Consolas', 18, false], ['Arial', 18, false], ['Courier New', 22, true], ['Arial', 22, true]];
    for (const [font, size, photo] of variants) {
      const tot = { truth: 0, ok: 0, missed: 0, extra: 0, ms: 0 };
      for (const f of files) {
        const text = await (await fetch(`/__test-ocr/${f}.txt`)).text();
        const rr = await read(await render(text, font, size, photo));
        const sc = score(seq(text), seq(rr.text));
        for (const k of ['truth', 'ok', 'missed', 'extra']) tot[k] += sc[k];
        tot.ms += rr.debug.ms;
      }
      results[`${font} ${size}${photo ? ' photo' : ''}`] = tot;
    }
    return results;
  });
}
