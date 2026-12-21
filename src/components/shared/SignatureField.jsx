import { useRef, useState, useEffect } from 'react';

// A person's saved signature: upload a scan/photo or draw it, stored once and reused on documents.
const MAX_W = 480, MAX_H = 170;

// Crops transparent margins and returns a PNG data URL (or null if the canvas is blank).
function exportInk(src) {
  const { width: w, height: h } = src;
  const d = src.getContext('2d').getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const pad = 4;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(src, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

// Turn a scan/photo into ink on a transparent background (white paper becomes see-through).
function cleanScan(img) {
  const k = Math.min(1, MAX_W / img.width, MAX_H / img.height);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const im = ctx.getImageData(0, 0, c.width, c.height);
  const p = im.data;
  for (let i = 0; i < p.length; i += 4) {
    const lum = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    const a = Math.min(1, Math.max(0, (225 - lum) / 85));   // paper (light) -> clear, ink (dark) -> solid
    p[i + 3] = Math.round(a * 255);
  }
  ctx.putImageData(im, 0, 0);
  return exportInk(c);
}

export default function SignatureField({ value, disabled, onSave, label = 'Signature' }) {
  const [mode, setMode] = useState(null);        // null | 'draw'
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const pad = useRef(null);
  const drawing = useRef(false);

  useEffect(() => {
    if (mode !== 'draw' || !pad.current) return;
    const c = pad.current, ctx = c.getContext('2d');
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111827';
  }, [mode]);

  const save = async (data) => {
    setBusy(true); setMsg('');
    try { await onSave(data); setMode(null); }
    catch (e) { setMsg(e?.message || 'Could not save the signature.'); }
    finally { setBusy(false); }
  };

  const onFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) { setMsg('Please choose an image file (PNG or JPG).'); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const data = cleanScan(img);
      if (!data) { setMsg('We could not find any ink in that image. Try a clearer scan on white paper.'); return; }
      save(data);
    };
    img.onerror = () => { URL.revokeObjectURL(url); setMsg('That file could not be read as an image.'); };
    img.src = url;
  };

  const pos = (e) => {
    const r = pad.current.getBoundingClientRect();
    return [(e.clientX - r.left) * (pad.current.width / r.width), (e.clientY - r.top) * (pad.current.height / r.height)];
  };
  const down = (e) => {
    drawing.current = true; pad.current.setPointerCapture(e.pointerId);
    const ctx = pad.current.getContext('2d'); const [x, y] = pos(e);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.1, y + 0.1); ctx.stroke();
  };
  const move = (e) => {
    if (!drawing.current) return;
    const ctx = pad.current.getContext('2d'); const [x, y] = pos(e);
    ctx.lineTo(x, y); ctx.stroke();
  };
  const up = () => { drawing.current = false; };
  const clear = () => { const c = pad.current; c.getContext('2d').clearRect(0, 0, c.width, c.height); };
  const useDrawn = () => {
    const data = exportInk(pad.current);
    if (!data) { setMsg('Draw your signature in the box first.'); return; }
    save(data);
  };

  return (
    <div className="qt-sigimg">
      <div className="qt-sigimg-h">{label}</div>
      {value && mode !== 'draw' && <div className="qt-sigimg-prev"><img src={value} alt="Saved signature" /></div>}
      {mode === 'draw' ? (
        <div>
          <canvas ref={pad} width={MAX_W} height={MAX_H} className="qt-sigpad"
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
          <div className="qt-sig-row">
            <button className="im-btn-ghost" type="button" onClick={clear} disabled={busy}>Clear</button>
            <button className="im-btn-ghost" type="button" onClick={() => { setMode(null); setMsg(''); }} disabled={busy}>Cancel</button>
            <button className="im-btn-ghost" type="button" onClick={useDrawn} disabled={busy}>Save signature</button>
          </div>
        </div>
      ) : (
        <div className="qt-sig-row">
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onFile} />
          <button className="im-btn-ghost" type="button" disabled={disabled || busy} onClick={() => fileRef.current?.click()}>
            {value ? 'Replace with a scan' : 'Upload a scan'}
          </button>
          <button className="im-btn-ghost" type="button" disabled={disabled || busy} onClick={() => { setMode('draw'); setMsg(''); }}>Draw it</button>
          {value && <button className="im-btn-ghost" type="button" disabled={disabled || busy} onClick={() => save(null)}>Remove</button>}
        </div>
      )}
      {msg && <div className="qt-hint" role="alert">{msg}</div>}
      <div className="qt-hint">Saved once and reused. It prints above the name on finalized quotations and sent invoices, never on drafts.</div>
    </div>
  );
}
